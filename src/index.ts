import type { CloudFrontRequest, CloudFrontRequestEvent, CloudFrontRequestResult, CloudFrontResultResponse } from 'aws-lambda';

import { isAllowed } from '../lib/config.ts';
import { RECORD_HEADER, headerValue, visitorRecord } from '../lib/record.ts';
import { refusal } from '../lib/refusal.ts';
import { judge } from '../lib/rules.ts';
import { currentRuntime, warn } from './runtime.ts';

// What a page loads by the dozen. A visitor refused the page gets nothing from these alone.
const STATIC = /\.(?:avif|css|gif|ico|jpe?g|js|map|mp4|otf|png|svg|ttf|txt|webm|webp|woff2?|xml)$/i;

/** CloudFront's viewer request: looks the visitor up, refuses one your rules match, and tags the rest for your origin. */
export async function handler(event: CloudFrontRequestEvent): Promise<CloudFrontRequestResult> {
    const request = event.Records[0]!.cf.request;
    // Any copy of the header a visitor sent goes first, which is what lets your origin trust it.
    delete request.headers[RECORD_HEADER];
    try {
        return await check(request) ?? request;
    } catch (err) {
        // A failure of our own never takes your site down.
        console.error('[internetdata] letting a request through after an error:', err);
        return request;
    }
}

// The refusal of a visitor your rules match. For any other, the record goes on the request's headers.
async function check(request: CloudFrontRequest): Promise<CloudFrontResultResponse | undefined> {
    if (STATIC.test(request.uri)) {
        return undefined;
    }
    const { settings, core } = await currentRuntime();
    if (settings === undefined || core === undefined || isAllowed(settings, request.clientIp, request.uri)) {
        return undefined;
    }
    const lookup = await core.evaluate(request.clientIp) ?? { blocked: false };
    const verdict = judge(lookup, settings, warn);
    if (verdict.matched) {
        console.log(JSON.stringify({
            internetdata: settings.action, ip: lookup.ip, signals: verdict.signals, path: request.uri,
        }));
        if (settings.action === 'block') {
            const accept = request.headers['accept']?.map((header) => header.value).join(',');
            const refused = refusal(accept, lookup.ip, verdict.signals, settings.blockMessage);
            return {
                status: String(refused.status),
                headers: Object.fromEntries(
                    Object.entries(refused.headers).map(([key, value]) => [key, [{ key: key, value: value }]]),
                ),
                body: refused.body,
            };
        }
    }
    if (settings.forward) {
        request.headers[RECORD_HEADER] = [{ key: 'X-InternetData', value: headerValue(visitorRecord(lookup, verdict)) }];
    }
    return undefined;
}
