import type {
    CloudFrontRequest, CloudFrontRequestEvent, CloudFrontRequestResult, CloudFrontResultResponse, Context,
} from 'aws-lambda';

import { InternetDataError } from '@internetdata/internetdata';
import type { Lookup } from '@internetdata/internetdata/middleware';

import { isAllowed } from '../lib/config.ts';
import { RECORD_HEADER, headerValue, isRecordHeader, visitorRecord } from '../lib/record.ts';
import { refusal } from '../lib/refusal.ts';
import { judge } from '../lib/rules.ts';
import { currentRuntime, warn } from './runtime.ts';

// What is left of CloudFront's 5 seconds to answer in, once a lookup has to have ended.
const SPARE_MS = 500;

/** CloudFront's viewer request: looks the visitor up, refuses one your rules match, and tags the rest for your origin. */
export async function handler(
    event: CloudFrontRequestEvent, context: Pick<Context, 'getRemainingTimeInMillis'>,
): Promise<CloudFrontRequestResult> {
    const request = event.Records[0]!.cf.request;
    request.headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !isRecordHeader(name)));
    try {
        return await check(request, context) ?? request;
    } catch (err) {
        // A failure of our own never takes your site down.
        console.error('[internetdata] letting a request through after an error:', err);
        return request;
    }
}

// The refusal of a visitor your rules match. For any other, the record goes on the request's headers.
async function check(
    request: CloudFrontRequest, context: Pick<Context, 'getRemainingTimeInMillis'>,
): Promise<CloudFrontResultResponse | undefined> {
    const { settings, lookUp } = await currentRuntime();
    if (settings === undefined || lookUp === undefined
        || isAllowed(settings, request.clientIp, request.uri, Object.keys(request.headers))) {
        return undefined;
    }
    const lookup = await within(context.getRemainingTimeInMillis() - SPARE_MS, lookUp(request.clientIp), request.clientIp);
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

// CloudFront answers a function that runs past its time with an error, so a lookup ends before that, whatever TIMEOUT_MS
// says.
async function within(ms: number, lookup: Promise<Lookup | undefined>, ip: string): Promise<Lookup> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Lookup>((resolve) => {
        timer = setTimeout(() => {
            resolve({ ip: ip, error: new InternetDataError('network', 'no answer in the time CloudFront gives'), blocked: false });
        }, Math.max(ms, 0));
    });
    try {
        return await Promise.race([lookup, late]) ?? { blocked: false };
    } finally {
        clearTimeout(timer);
    }
}
