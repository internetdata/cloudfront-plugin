import * as z from 'zod/mini';

import { inRanges, parseRange, type Range } from './address.ts';
import { isCountry } from './countries.ts';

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
    /** What `BLOCK_COMPANIES` names as one company though it may be several: names with commas alone between them. */
    joinedCompanies?: string;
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
    INTERNETDATA_API_KEY: field((v, fail) => {
        if (v === '') {
            return fail('is not set');
        }
        // A key copied out of a document can bring a curly quote or an invisible space along.
        return /^[!-~]+$/.test(v) ? v : fail('holds a character no key has: copy it again from the console');
    }),
    INTERNETDATA_BASE_URL: field((v, fail) => {
        if (v === '') {
            return undefined;
        }
        // The SDK refuses one as it starts, which would fail every request. Never repeated here: a page shows these words.
        if (holdsLogin(v)) {
            return fail('holds a user name or a password, which a lookup cannot send');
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
    BLOCK_COMPANIES: companies(),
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

/** The name of every setting. */
export const SETTINGS: readonly string[] = Object.keys(schema.shape);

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
            joinedCompanies: joined(env.BLOCK_COMPANIES ?? ''),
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

// A step up or in place, with either slash, with the semicolon a Java server ends a part of a path at, and with the marks
// a path itself ends at. A NUL stands here for any control character, space or DEL: nothing to one server and the end of the
// path to another, so it may stand between any two characters and after the last.
const DOTS = /(?:^|[/\\])\0?\.\0?\.?\0?(?:[/\\;?#\0]|$)/;
const ESCAPE = /%\0?([0-9a-f])\0?([0-9a-f])/gi;
// A character in a spelling some servers still read as a dot or a slash: `%u002e`, or its full-width form.
const ODD = /%[uU][0-9a-fA-F]{4}|\xef\xbc[\x8e\x8f\xbc]/;
// Bytes that are UTF-8, a character here for each. Some older servers read others, such as a dot written as `%c0%ae`, longer
// than it has to be, and a character encoded twice in part is no UTF-8 after the first round.
const UTF8 = /^(?:[\0-\x7f]|[\xc2-\xdf][\x80-\xbf]|(?:\xe0[\xa0-\xbf]|[\xe1-\xef][\x80-\xbf]|\xf0[\x90-\xbf][\x80-\xbf]|[\xf1-\xf4][\x80-\xbf]{2})[\x80-\xbf])*$/;

/**
 * Whether what follows an allowed path can lead out of it: `/webhooks/..%2Fadmin` is `/admin` to many servers, and
 * `/webhooks/..%252Fadmin` where a proxy and an app each decode it once. An escape that hides no step is let be.
 */
function leadsOut(rest: string): boolean {
    let text = rest;
    for (let round = 0; round < 4; round++) {
        text = text.replace(/[\0- \x7f]+/g, '\0');
        const bytes = text.replaceAll('\0', '');
        if (DOTS.test(text) || ODD.test(bytes) || !UTF8.test(bytes)) {
            return true;
        }
        const decoded = text.replace(ESCAPE, (_, high: string, low: string) => String.fromCharCode(parseInt(high + low, 16)));
        if (decoded === text) {
            return false;
        }
        text = decoded;
    }
    return true;
}

/**
 * Whether `ALLOW_IPS` or `ALLOW_PATHS` keeps a request to `url`, or to a path alone, from being looked up. It is judged as
 * the platform hands it over, unparsed where it can be: `/webhooks//../admin` parses to `/webhooks/admin`, and a server
 * that merges slashes first reads `/admin`. What an allowed path itself holds is the owner's word, so only what follows it
 * is judged, a raw `#` and what comes after it included, since some servers keep one in a path.
 */
export function isAllowed(settings: Settings, ip: string | undefined, url: string): boolean {
    const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#\\]*/i, '').replace(/\?.*$/s, '');
    return settings.allowPaths.some((prefix) => path.startsWith(prefix) && !leadsOut(path.slice(prefix.length)))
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

// A login in a base URL, with a slash in its password or no scheme in front too, so that no message repeats one. An `@` in a
// URL's path is none.
function holdsLogin(baseUrl: string): boolean {
    if (!baseUrl.includes('@')) {
        return false;
    }
    try {
        const url = new URL(baseUrl);
        return !/^https?:$/.test(url.protocol) || url.username !== '' || url.password !== '';
    } catch {
        return true;
    }
}

function countries() {
    return field((v, fail) => split(v).map((e) => {
        const code = e.toUpperCase();
        if (isCountry(code)) {
            return code;
        }
        return fail(`names "${e}", which is not a two-letter country code${code === 'UK' ? ': Britain\'s is GB' : ''}`);
    }));
}

// Domains and names, separated by semicolons, since a name can hold a comma. Domains alone can take commas too. Among
// semicolons an entry is one company as it stands, such as `Amazon.com, Inc.`, which reads as a domain and a name.
function companies() {
    return field((v, fail) => v.split(';').flatMap((entry) => {
        const parts = entry.split(',').map((part) => part.trim()).filter((part) => part !== '');
        const domains = parts.filter((part) => /^[^\s.]+(?:\.[^\s.]+)+$/.test(part) && !isForm(part));
        if (parts.length < 2 || domains.length === parts.length) {
            return parts;
        }
        // `Example.com, S.R.L`: a domain, and the name it opens. It can only be the one company.
        if (domains.length === 1 && domains[0] === parts[0] && parts.slice(1).every(isForm) && !v.includes(';')) {
            return [parts[0]!, entry.trim()];
        }
        return domains.length === 0 || v.includes(';')
            ? [entry.trim()]
            : fail(`names "${entry.trim()}": separate each company with a semicolon, or end it with one if it is one name`);
    }));
}

// What a company's name can end in after a comma, with its dots and spaces out.
const FORMS = new Set((
    'inc incorporated llc ltd limited corp corporation co company lp llp plc pllc gmbh ag kg ug se sa sas sarl spa srl sl '
    + 'slu bv nv ab as aps oy sro doo dooel ooo lda ltda ptyltd pteltd pvtltd coltd kk'
).split(' '));

function isForm(part: string): boolean {
    return FORMS.has(part.toLowerCase().replace(/[.\s]/g, ''));
}

// `Example Inc, Acme Inc`, which is read as one company's name. `Example Hosting, Inc.` is one, and so is a name that a
// semicolon ends.
function joined(value: string): string | undefined {
    const parts = value.split(',').map((part) => part.trim()).filter((part) => part !== '');
    return parts.length < 2 || value.includes(';') || parts.every((part) => part.includes('.') && !/\s/.test(part))
        || parts.slice(1).every(isForm)
        ? undefined
        : value.trim();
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
