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

/**
 * A `fetch` that sends a lookup once more when the first try found no connection. A platform freezes this code between
 * requests, and the connection kept over such a pause can be one the API has closed since. Both tries share one time limit.
 */
export function reconnecting(send: typeof fetch): typeof fetch {
    return async (input, init) => {
        const request = new Request(input, init);
        try {
            return await send(request);
        } catch (err) {
            // Fastly's requests have no signal.
            if ((request as { signal?: { aborted: boolean } }).signal?.aborted === true) {
                throw err;
            }
            return send(request);
        }
    };
}

const FAILURES = 3;
const REST_MS = 30_000;

/**
 * A `fetch` for the client that rests for half a minute once three calls in a row found no API to answer, so that an
 * outage holds up a few visitors and not every one. A refusal of the key or a used-up quota is the same for every address,
 * so one is given again for as long, without a call. It sits under the caches, so an address whose answer is kept is judged
 * all the while. When a rest ends, one call tries the API while the others go on failing at once.
 */
export function resting(send: typeof fetch): typeof fetch {
    let failures = 0;
    let until = 0;
    let trying = false;
    let refused: { until: number; again: () => Response } | undefined;
    const failed = () => {
        failures++;
        until = Date.now() + REST_MS;
    };
    return async (input, init) => {
        if (refused !== undefined && Date.now() < refused.until) {
            return refused.again();
        }
        const probe = failures >= FAILURES;
        if (probe && (trying || Date.now() < until)) {
            throw new Error('the API didn\'t answer the last lookups, so this one was not sent');
        }
        trying ||= probe;
        try {
            const response = await send(input, init);
            // Read here, so an answer that stops after its headers, or is some error page's, counts as none.
            const body = response.body === null ? null : await response.text();
            const refusal = refusesAll(response);
            if (response.status >= 500 || ((response.ok || refusal) && !isJson(body))) {
                failed();
            } else {
                failures = 0;
            }
            const { status, statusText, headers } = response;
            const again = () => new Response(body, { status: status, statusText: statusText, headers: headers });
            refused = refusal && isJson(body) ? { until: Date.now() + REST_MS, again: again } : undefined;
            return again();
        } catch (err) {
            failed();
            throw err;
        } finally {
            trying &&= !probe;
        }
    };
}

// Of the API's own answers alone: a gateway's page can refuse one lookup and take the next, so it counts as no answer.
// A 429 with Retry-After is a burst, over in a moment. One without is the quota, used up until it resets.
function refusesAll(response: Response): boolean {
    return response.status === 401 || response.status === 403
        || (response.status === 429 && !response.headers.has('retry-after'));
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
