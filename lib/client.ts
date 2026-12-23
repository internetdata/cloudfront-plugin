import { InternetData } from '@internetdata/internetdata';
import type { Lookup } from '@internetdata/internetdata/middleware';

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
 * Lookups that rest for half a minute once three in a row found no API to answer, so that an outage holds up a few
 * visitors and not every one. While they rest, each visitor's lookup has failed as the last one did.
 */
export function resting<In>(
    lookUp: (input: In) => Promise<Lookup | undefined>,
): (input: In) => Promise<Lookup | undefined> {
    let failures = 0;
    let until = 0;
    let last: Lookup | undefined;
    return async (input) => {
        if (last !== undefined && Date.now() < until) {
            return { ...(last.error === undefined ? {} : { error: last.error }), blocked: false };
        }
        const found = await lookUp(input);
        const kind = found?.error?.kind;
        if (kind === 'network' || kind === 'server_error') {
            failures++;
            last = found;
            until = failures >= FAILURES ? Date.now() + REST_MS : 0;
        } else {
            failures = 0;
            last = undefined;
        }
        return found;
    };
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
