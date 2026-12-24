import { InternetData } from '@internetdata/internetdata';

import type { Settings } from './config.ts';

/**
 * A client of the InternetData API whose requests name this template, and its version, ahead of the SDK's own. It holds
 * the answers for the last `max` addresses.
 */
export function createClient(
    settings: Settings, userAgent: string, max = 10_000, send: typeof fetch = fetch,
): InternetData {
    return new InternetData({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        cache: settings.cacheTtl === 0 ? false : { max: max, ttlMs: settings.cacheTtl * 1000 },
        // One try: letting a visitor through beats holding them for a second.
        retries: 0,
        timeoutMs: settings.timeoutMs,
        fetch: (input, init) => {
            const request = new Request(input, init);
            const sdk = request.headers.get('user-agent');
            request.headers.set('user-agent', sdk === null ? userAgent : `${userAgent} ${sdk}`);
            return send(request);
        },
    });
}

const FAILURES = 3;
const REST_MS = 30_000;

/**
 * A `fetch` for the client that rests for half a minute once three calls in a row found no API to answer, so that an
 * outage holds up a few visitors and not every one. It sits under the caches, so an address whose answer is kept is
 * judged all the while. When a rest ends, one call tries the API while the others go on failing at once.
 */
export function resting(send: typeof fetch): typeof fetch {
    let failures = 0;
    let until = 0;
    let trying = false;
    const failed = () => {
        failures++;
        until = Date.now() + REST_MS;
    };
    return async (input, init) => {
        const probe = failures >= FAILURES;
        if (probe && (trying || Date.now() < until)) {
            throw new Error('the API didn\'t answer the last lookups, so this one was not sent');
        }
        trying ||= probe;
        try {
            const response = await send(input, init);
            // Read here, so an answer that stops after its headers, or is some error page's, counts as none.
            const body = response.body === null ? null : await response.text();
            if (response.status >= 500 || (response.ok && !isJson(body))) {
                failed();
            } else {
                failures = 0;
            }
            return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
        } catch (err) {
            failed();
            throw err;
        } finally {
            trying &&= !probe;
        }
    };
}

function isJson(body: string | null): boolean {
    try {
        JSON.parse(body ?? '');
        return true;
    } catch {
        return false;
    }
}

/** A misconfiguration is the same on every request, so each message is said once per instance. */
export function onceEach(sink: (message: string) => void): (message: string) => void {
    const seen = new Set<string>();
    return (message) => {
        if (!seen.has(message)) {
            seen.add(message);
            sink(`[internetdata] ${message}`);
        }
    };
}
