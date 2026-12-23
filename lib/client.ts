import { InternetData } from '@internetdata/internetdata';

import type { Settings } from './config.ts';

/** A client of the InternetData API whose requests name this template, and its version, ahead of the SDK's own. */
export function createClient(settings: Settings, userAgent: string, send: typeof fetch = fetch): InternetData {
    return new InternetData({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        cache: settings.cacheTtl === 0 ? false : { ttlMs: settings.cacheTtl * 1000 },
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
