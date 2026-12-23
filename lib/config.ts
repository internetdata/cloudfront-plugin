import * as z from 'zod/mini';

import { inRanges, parseRange, type Range } from './address.ts';

/** What `BLOCK` can name: each is one flag of a lookup answer. */
export const SIGNALS = [
    'vpn', 'tor', 'pubproxy', 'resproxy', 'mobproxy', 'dcproxy', 'ispproxy', 'hosting', 'relay', 'smtp',
] as const;
export type Signal = (typeof SIGNALS)[number];

export const ACTIONS = ['block', 'log'] as const;
export type Action = (typeof ACTIONS)[number];

/** Every setting by its name, as the platform hands it over: a string, or nothing where it isn't set. */
export type Env = Record<string, string | undefined>;

export interface Settings {
    apiKey: string;
    baseUrl?: string;
    block: Signal[];
    /** Countries whose visitors match, as ISO 3166-1 alpha-2 codes. */
    blockCountries: string[];
    /** When set, the only countries whose visitors don't match. */
    allowCountries: string[];
    /** Networks whose visitors match, by AS number. */
    blockAsns: number[];
    /** Companies whose visitors match, by domain or name. */
    blockCompanies: string[];
    action: Action;
    allowIps: Range[];
    allowPaths: string[];
    blockMessage?: string;
    failClosed: boolean;
    forward: boolean;
    timeoutMs: number;
    /** How long an answer is kept, in seconds. */
    cacheTtl: number;
}

export type Parsed = { ok: true; settings: Settings } | { ok: false; problems: string[] };

const schema = z.object({
    INTERNETDATA_API_KEY: field((v, fail) => (v === '' ? fail('is not set') : v)),
    INTERNETDATA_BASE_URL: field((v, fail) => {
        if (v === '') {
            return undefined;
        }
        return /^https?:\/\/[^/\s]+/.test(v) ? v : fail(`is "${v}", not an http or https URL`);
    }),
    BLOCK: field((v, fail) => split(v).map((e) => {
        const signal = SIGNALS.find((s) => s === e.toLowerCase());
        return signal ?? fail(`names "${e}", which is none of ${SIGNALS.join(', ')}`);
    })),
    BLOCK_COUNTRIES: countries(),
    ALLOW_COUNTRIES: countries(),
    BLOCK_ASNS: field((v, fail) => split(v).map((e) => {
        const asn = Number(/^(?:AS)?(\d{1,10})$/i.exec(e)?.[1]);
        return asn >= 1 && asn <= 4_294_967_295 ? asn : fail(`names "${e}", which is not an AS number like AS9009`);
    })),
    BLOCK_COMPANIES: field((v) => v.split(',').map((e) => e.trim()).filter((e) => e !== '')),
    ACTION: field((v, fail) => {
        const action = ACTIONS.find((a) => a === (v.toLowerCase() || 'block'));
        return action ?? fail(`is "${v}", not ${ACTIONS.join(' or ')}`);
    }),
    ALLOW_IPS: field((v, fail) => split(v).map((e) => {
        return parseRange(e) ?? fail(`names "${e}", which is not an address or a range`);
    })),
    ALLOW_PATHS: field((v, fail) => split(v).map((e) => {
        return e.startsWith('/') ? e : fail(`names "${e}", which does not start with a slash`);
    })),
    BLOCK_MESSAGE: field((v) => (v === '' ? undefined : v)),
    FAIL_CLOSED: flag(false),
    FORWARD: flag(true),
    TIMEOUT_MS: whole(2500, 100, 30_000),
    CACHE_TTL: whole(3600, 0, 86_400),
});

/** The settings these values hold, or every problem with them, each opening with the setting's name. */
export function parseSettings(env: Env): Parsed {
    const parsed = schema.safeParse(env);
    if (!parsed.success) {
        return {
            ok: false,
            problems: parsed.error.issues.map((issue) => `${String(issue.path[0] ?? '')} ${issue.message}`),
        };
    }
    const v = parsed.data;
    if (v.BLOCK_COUNTRIES.length > 0 && v.ALLOW_COUNTRIES.length > 0) {
        return { ok: false, problems: ['BLOCK_COUNTRIES and ALLOW_COUNTRIES are both set: set one of them'] };
    }
    return {
        ok: true,
        settings: {
            apiKey: v.INTERNETDATA_API_KEY,
            baseUrl: v.INTERNETDATA_BASE_URL,
            block: [...new Set(v.BLOCK)],
            blockCountries: v.BLOCK_COUNTRIES,
            allowCountries: v.ALLOW_COUNTRIES,
            blockAsns: [...new Set(v.BLOCK_ASNS)],
            blockCompanies: v.BLOCK_COMPANIES,
            action: v.ACTION,
            allowIps: v.ALLOW_IPS,
            allowPaths: v.ALLOW_PATHS,
            blockMessage: v.BLOCK_MESSAGE,
            failClosed: v.FAIL_CLOSED,
            forward: v.FORWARD,
            timeoutMs: v.TIMEOUT_MS,
            cacheTtl: v.CACHE_TTL,
        },
    };
}

/** Whether `ALLOW_IPS` or `ALLOW_PATHS` keeps this request from being looked up. */
export function isAllowed(settings: Settings, ip: string | undefined, path: string): boolean {
    return settings.allowPaths.some((prefix) => path.startsWith(prefix))
        || (ip !== undefined && inRanges(ip, settings.allowIps));
}

// One setting: its text, trimmed, parsed by `parse`, which reports a problem through `fail`.
function field<T>(parse: (value: string, fail: (message: string) => never) => T) {
    return z.pipe(z.optional(z.string()), z.transform((raw: string | undefined, ctx) => {
        const fail = (message: string): never => {
            ctx.issues.push({ code: 'custom', input: raw, message: message });
            return z.NEVER;
        };
        return parse((raw ?? '').trim(), fail);
    }));
}

function countries() {
    return field((v, fail) => split(v).map((e) => {
        const code = e.toUpperCase();
        return /^[A-Z]{2}$/.test(code) ? code : fail(`names "${e}", which is not a two-letter country code`);
    }));
}

function flag(fallback: boolean) {
    return field((v, fail) => {
        const lower = v.toLowerCase();
        if (lower === '') {
            return fallback;
        }
        return lower === 'true' || lower === 'false' ? lower === 'true' : fail(`is "${v}", not true or false`);
    });
}

function whole(fallback: number, min: number, max: number) {
    return field((v, fail) => {
        if (v === '') {
            return fallback;
        }
        const n = Number(v);
        return Number.isInteger(n) && n >= min && n <= max
            ? n
            : fail(`is "${v}", not a whole number from ${min} to ${max}`);
    });
}

function split(text: string): string[] {
    return text.split(/[\s,]+/).filter((e) => e !== '');
}
