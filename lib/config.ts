import { InternetData } from '@internetdata/internetdata';
import * as z from 'zod/mini';

import { inRanges, parseRange, type Range } from './address.ts';
import { isCountry } from './countries.ts';
import { isUnseen, LOOK_ALIKES } from './looks.ts';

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
        if (v.includes('@') && !isTaken(v)) {
            return fail('has an @ in its path, which a lookup cannot send');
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
// a path itself ends at. A NUL stands here for any control character, space, DEL or stray byte: nothing to one server and
// the end of the path to another, so any number may stand between two characters and after the last. After a lone dot it is
// no end, since `. Notes.txt` steps nowhere.
// A name that ends in two dots counts too: a server that puts a folder in place of `/assets` reads `/assets../admin` as a step up.
const DOTS = /(?:^|[/\\])\0*\.\0*(?:\.\0*(?:[/\\;?#\0]|$)|[/\\;?#]|$)|[^./\\\0]\0*\.\0*\.\0*(?:[/\\;?#]|$)/;
// Only the first segment can finish a dot that the configured prefix began.
const FIRST_DOT = /^\0*\.\0*(?:[/\\;?#]|$)/;
// A server can also end the path at a NUL, behind that same dot or behind the two dots that end a name: `/files/.%00x`,
// `/assets/img..%00x`. `blank` marks a space with the same byte, and `/assets/hm..%20a.txt` leads nowhere, so a dot ahead of
// one counts only in a path that holds an escaped NUL too, in whichever round each of them shows.
const DOT_ENDED = /^\0*\.\0/;
const NAME_ENDED = /[^./\\\0]\0*\.\0*\.\0/;
const LATER_BYTE = '(?:\\x80|%(?:25)*80)';
// Half of a character past U+FFFF, `%ude00`, is none, though its last byte is zero.
const ESCAPED_NUL = new RegExp(`%(?:25)*(?:00|u(?!d[89a-f])[0-9a-f]{2}00)|(?:\\xc0|%(?:25)*c0)${LATER_BYTE}|(?:\\xe0|%(?:25)*e0)${LATER_BYTE}{2}`
    + `|(?:\\xf0|%(?:25)*f0)${LATER_BYTE}{3}|(?:\\xf8|%(?:25)*f8)${LATER_BYTE}{4}|(?:\\xfc|%(?:25)*fc)${LATER_BYTE}{5}`, 'i');
// A step up alone, for a text read more loosely: `\xc9./x` with its stray byte out is no step in place, nor is `50%if./b`,
// where `%if` is a slash to a decoder that counts on past F.
const STEP_UP = /(?:^|[/\\])\0*\.\0*\.\0*(?:[/\\;?#\0]|$)|[^./\\\0]\0*\.\0*\.\0*(?:[/\\;?#]|$)/;
const ESCAPE = /%\0*([0-9a-f])\0*([0-9a-f])/gi;
// `%c0%qf`, as an old decoder reads it that counts on past F.
const LOOSE_ESCAPE = /%\0*([0-9a-z])\0*([0-9a-z])/gi;
// Several together, since a character past U+FFFF is written as two.
const WIDE_ESCAPES = /(?:%\0*u(?:\0*[0-9a-f]){4})+/gi;

// A character of UTF-8 past ASCII, in bytes that a NUL can stand between, and the bytes that are part of none.
const LETTER = [
    '[\\xc2-\\xdf]N[\\x80-\\xbf]', '\\xe0N[\\xa0-\\xbf]N[\\x80-\\xbf]', '\\xedN[\\x80-\\x9f]N[\\x80-\\xbf]',
    '[\\xe1-\\xec\\xee\\xef]N[\\x80-\\xbf]N[\\x80-\\xbf]', '\\xf0N[\\x90-\\xbf]N[\\x80-\\xbf]N[\\x80-\\xbf]',
    '[\\xf1-\\xf3]N[\\x80-\\xbf]N[\\x80-\\xbf]N[\\x80-\\xbf]', '\\xf4N[\\x80-\\x8f]N[\\x80-\\xbf]N[\\x80-\\xbf]',
].join('|');
const LETTERS = new RegExp(LETTER.replaceAll('N', '\\0*'), 'g');
const STRAYS = new RegExp(`(${LETTER.replaceAll('N', '')})|[\\x80-\\xff]`, 'g');
// A step up with a stray byte behind it, which a server may read the path no further than. Each is marked by its kind, since
// `.\x80.\xe9` may lose the one between its dots and end at the other: a first byte, a later one, half of a character past
// U+FFFF, a retired five- or six-byte lead, a byte that never started a character, or a lead above the Unicode limit.
const [FIRST, LATER, HALF, RETIRED, WASTE, TOO_HIGH] = ['\u0100', '\u0101', '\u0102', '\u0103', '\u0104', '\u0105'];
const MARKS = /[\u0100-\u0105]/g;
const CUT_STEP = /(^|[/\\])([\0\u0100-\u0105]*)\.([\0\u0100-\u0105]*)\.\0*([\u0100-\u0105])/g;
// The first byte of a character with another's behind it, which a server may drop: `%c0%c0%ae` is a dot too.
const LONE_LEADS = /[\xc0-\xff]\0*(?=[\xc0-\xff])/g;
// The bytes that UTF-8 never had a use for, which one may drop too: `%c0%ff%ae`. And with them those of its five and six
// byte forms, which it has no use for any more.
const UNUSED = [/[\xf5-\xf7\xfe\xff]/g, /[\xf5-\xff]/g];

// ASCII in more bytes of UTF-8 than it takes, `%c0%ae`, as a server reads it that checks neither the length nor that the
// later bytes are later bytes: `%e0%40%ae` is a dot too.
const NONE = '\\0*[\\0@\\x80\\xc0]';
const HIGH = '\\0*([\\0\\x01@A\\x80\\x81\\xc0\\xc1])';
const overlong = (none: string, high: string, last: string) => new RegExp(
    `(?:([\\xc0\\xc1])|\\xe0${high}|\\xf0${none}${high}|\\xf8(?:${none}){2}${high}|\\xfc(?:${none}){3}${high})[\\0\\u0102]*(${last})`, 'g');
const OVERLONG = overlong(NONE, HIGH, '[^\\0\\u0102]');
// Some decoders check only the final byte.
const OVERLONG_LAST = overlong(NONE, HIGH, '[\\x80-\\xbf]');
// And one that checks every later byte, so a stray `%c0` or `%e0%41` behind two dots is left for a server to end at.
const OVERLONG_ALONE = overlong('\\0*\\x80', '\\0*([\\x80\\x81])', '[\\x80-\\xbf]');

const UTF8 = new TextDecoder();

/** The ASCII that some server reads a look-alike as, the full-width dot say, or the character as it stands. */
function lookAlike(letter: string): string {
    const character = UTF8.decode(Uint8Array.from(letter.replaceAll('\0', ''), (byte) => byte.charCodeAt(0)));
    // A decoder gives nothing for a byte order mark.
    if (character === '' || isUnseen(character)) {
        return '\0';
    }
    return LOOK_ALIKES.get(character) ?? letter;
}

/** A text with each `%u002e` put as the character it stands for. */
function widen(text: string, wide: (codes: number[]) => string): string {
    return shorten(text.replace(WIDE_ESCAPES, (found) =>
        wide(found.replaceAll('\0', '').slice(2).split(/%u/i).map((hex) => parseInt(hex, 16)))));
}

/** A text as it stands, and without the bytes that a server may drop. None leaves a NUL, since what's dropped ends nothing. */
function dropped(text: string): Set<string> {
    const texts = [text, ...UNUSED.map((bytes) => text.replace(bytes, ''))];
    return new Set(texts.flatMap((each) => [each, each.replace(LONE_LEADS, '')]).map(shorten));
}

/** A text with each look-alike put as the character it is taken for. */
function fold(text: string): string {
    // A run of characters that show nothing is one of NULs by now, and OVERLONG would try each way of sharing it out.
    return shorten(text.replace(LETTERS, lookAlike));
}

/** A text with each ASCII character that is written in more bytes than it takes put as that character. */
function cutShort(text: string, overlong: RegExp): string {
    return text.replace(overlong, (_, ...found: (string | undefined)[]) => {
        const high = found.slice(0, 5).find((byte) => byte !== undefined)!;
        return String.fromCharCode((high.charCodeAt(0) & 1) << 6 | found[5]!.charCodeAt(0) & 0x3f);
    });
}

/**
 * A marked text with each cut step ended where a server may end it. A server that ends at one kind of stray byte drops none of
 * that kind, so a name whose initials are all of one, `\xc9.\xc9.\xc9tude.pdf`, is no step.
 */
function cutSteps(marked: string): string {
    return marked.replace(CUT_STEP, (found: string, slash: string, before: string, between: string, end: string) => {
        const isName = [before, between].every((part) => part.includes(end) && !/[^\0]/.test(part.replaceAll(end, '')));
        return isName ? found : `${slash}..\0`;
    });
}

/** What a stray byte is marked as, by its kind. */
function markOf(byte: string): string {
    if (byte < '\xc0') {
        return LATER;
    }
    if (byte < '\xf5') {
        return FIRST;
    }
    if (byte < '\xf8') {
        return TOO_HIGH;
    }
    return byte < '\xfe' ? RETIRED : WASTE;
}

/** Text as its bytes in UTF-8, a character each. */
function utf8(text: string): string {
    return Array.from(new TextEncoder().encode(text), (byte) => String.fromCharCode(byte)).join('');
}

// `%u00af`, which one server writes in UTF-8 and another cuts to a byte.
// Half of a character past U+FFFF is no letter, and one may drop it.
const paired = (codes: number[]) => String.fromCharCode(...codes).replace(/[\ud800-\udfff]/gu, '\0');
const asLetters = (codes: number[]) => utf8(paired(codes));
const asBytes = (codes: number[]) => String.fromCharCode(...codes.map((code) => code & 0xff));
const asWholeBytes = (codes: number[]) => asBytes(paired(codes).split('').map((half) => half.charCodeAt(0)));
// Where each half is decoded alone, one may drop both.
const isHalf = (code: number) => code >= 0xd800 && code <= 0xdfff;
const halvesAs = (mark: string) => (codes: number[]) => codes.map((code) => isHalf(code) ? mark : asBytes([code])).join('');
const asHalfLetters = (codes: number[]) => codes.map((code) => isHalf(code) ? HALF : utf8(String.fromCharCode(code))).join('');
const asRestLetters = (codes: number[]) => asLetters(codes.filter((code) => !isHalf(code)));
const WIDE = [asLetters, asBytes, asWholeBytes, halvesAs(HALF), asHalfLetters];
const WIDE_REST = [halvesAs(''), asRestLetters];

/** Text with each control character, space and DEL as a NUL. */
function blank(text: string): string {
    return text.replace(/[\0- \x7f]/g, '\0');
}

/** No more NULs in a row than a character has bytes, or a pattern that skips them tries each way of sharing them out. */
function shorten(text: string): string {
    return text.replace(/\0{7,}/g, '\0'.repeat(6));
}

// The most of a path's readings that is gone through together, in characters. Fastly's runtime takes some 80 ms over as much.
const WORK = 32_768;
const ROUNDS = 6;

/**
 * Whether what follows an allowed path can lead out of it: `/webhooks/..%2Fadmin` is `/admin` to many servers, and
 * `/webhooks/..%252Fadmin` where a proxy and an app each decode it once. An escape that hides no step is let be, and so is
 * a look-alike or a stray byte in a file's name. A path with escapes that is too long or too tangled to read through counts
 * as leading out.
 */
function leadsOut(rest: string, partialSegment: boolean): boolean {
    // With nothing to decode or to fold, a path of any length reads one way.
    if (/^[!-$&-~]*$/.test(rest)) {
        return DOTS.test(rest);
    }
    if (rest.length > WORK || (partialSegment && rest.includes('\0'))) {
        return true;
    }
    // A platform hands over a path's raw bytes as they are or as characters.
    let texts: [string, RegExp][] = [...new Set([rest.replace(/[^\0-\xff]+/gu, utf8), utf8(rest)])].map((text) => [text, DOTS]);
    const seen = new Set<string>();
    let hasNul = rest.includes('\0');
    let endsThere = false;
    let work = 0;
    for (let round = 0; round < ROUNDS; round++) {
        const next: [string, RegExp][] = [];
        for (const [long, pattern] of texts) {
            const text = shorten(long);
            for (const [read, step] of readings(text, pattern)) {
                work += read.length;
                hasNul ||= ESCAPED_NUL.test(read);
                endsThere ||= NAME_ENDED.test(read) || (partialSegment && DOT_ENDED.test(read));
                if (work > WORK || step.test(read) || (hasNul && endsThere) || (partialSegment && FIRST_DOT.test(read))) {
                    return true;
                }
                // Without a percent sign, no later round reads it any other way.
                if (!read.includes('%')) {
                    continue;
                }
                for (const [digits, then] of [[ESCAPE, step], [LOOSE_ESCAPE, STEP_UP]] as const) {
                    const decoded = read.replace(digits, (_, high: string, low: string) =>
                        asBytes([parseInt(high, 36) * 16 + parseInt(low, 36)]));
                    const key = `${then === DOTS ? '1' : '2'}${decoded}`;
                    if (decoded !== text && !seen.has(key) && !seen.has(`1${decoded}`)) {
                        seen.add(key);
                        next.push([decoded, then]);
                    }
                }
            }
        }
        if (next.length === 0) {
            return false;
        }
        texts = next;
    }
    return true;
}

/**
 * The ways that servers read a text before they decode it, each with the pattern of a step out in it. One folds what the
 * next takes as it stands, or drops a byte that the next keeps. It is folded with its control characters too, since `%c1%1c`
 * is a backslash whose second byte is one, and they stay in for the next round, where the first byte may only then be
 * decoded.
 */
function readings(text: string, step: RegExp): Map<string, RegExp> {
    const keep = (target: Map<string, RegExp>, read: string, pattern: RegExp) => {
        if (!target.has(read) || pattern === DOTS) {
            target.set(read, pattern);
        }
    };
    const plain = shorten(blank(text));
    const wide = new Map<string, RegExp>([[text, step], [plain, step]]);
    for (const each of [text, plain]) {
        for (const as of WIDE) {
            keep(wide, widen(each, as), step);
        }
        for (const as of WIDE_REST) {
            keep(wide, widen(each, as), STEP_UP);
        }
    }
    const steps = new Map<string, RegExp>([[text, step], [plain, step]]);
    for (const [each, pattern] of wide) {
        for (const start of dropped(each)) {
            const folded = fold(start);
            for (const read of [folded, cutShort(folded, OVERLONG), cutShort(folded, OVERLONG_LAST),
                cutShort(folded, OVERLONG_ALONE)]) {
                keep(steps, read, pattern);
                keep(steps, shorten(blank(read)), pattern);
            }
        }
    }
    for (const read of [...steps.keys()]) {
        const marked = read.replace(STRAYS, (byte, letter?: string) => letter ?? markOf(byte));
        const strayless = shorten(cutSteps(marked).replace(MARKS, ''));
        if (!steps.has(strayless)) {
            steps.set(strayless, STEP_UP);
        }
    }
    return steps;
}

/**
 * Whether `ALLOW_IPS` or `ALLOW_PATHS` keeps a request to `url`, or to a path alone, from being looked up. It is judged as
 * the platform hands it over, unparsed where it can be: `/webhooks//../admin` parses to `/webhooks/admin`, and a server
 * that merges slashes first reads `/admin`. What an allowed path itself holds is the owner's word, so only what follows it
 * is judged, a raw `#` and what comes after it included, since some servers keep one in a path.
 */
export function isAllowed(
    settings: Settings,
    ip: string | undefined,
    url: string,
    headerNames: Iterable<string>,
): boolean {
    if (ip !== undefined && inRanges(ip, settings.allowIps)) {
        return true;
    }
    if (settings.allowPaths.length === 0) {
        return false;
    }
    const path = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#\\]*/i, '').replace(/\?.*$/s, '');
    // What stands behind its last slash is judged with what follows, since `/files/.` begins `/files/..%00x` too.
    const allowedPath = settings.allowPaths.some((prefix) => {
        if (!path.startsWith(prefix)) {
            return false;
        }
        const start = /^.*(?:[/\\]|%2f|%5c)/is.exec(prefix)?.[0].length ?? 0;
        // And what follows alone, since `/assets` before `../admin` is a folder to a server that puts another in its place.
        return !leadsOut(path.slice(prefix.length), false)
            && (start === prefix.length || !leadsOut(path.slice(start), true));
    });
    return allowedPath && !routesByHeader(headerNames);
}

/** A server can select a different page from these headers, with punctuation normalized to dashes. */
export function routesByHeader(headerNames: Iterable<string>): boolean {
    for (const name of headerNames) {
        if (/^(?:x[^a-z0-9](?:original|rewrite)[^a-z0-9]url|(?:x[^a-z0-9])?script[^a-z0-9]name|path[^a-z0-9]info)$/i.test(name)) {
            return true;
        }
    }
    return false;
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

/** Whether the InternetData library takes this base URL. It refuses one with an `@` past the host. */
function isTaken(baseUrl: string): boolean {
    try {
        return Boolean(new InternetData({ apiKey: 'unused', baseUrl: baseUrl }));
    } catch {
        return false;
    }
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
        const dotted = parts.filter((part) => /^[^\s.]+(?:\.[^\s.]+)+$/.test(part));
        const domains = dotted.filter((part) => !isForm(part)).length;
        // `Example.com, S.R.L` is a list of domains to all but a reader who knows the form, so its domain counts.
        const isName = v.includes(';') && domains === 1 && parts.some(isForm);
        if (parts.length < 2 || (domains > 0 && dotted.length === parts.length && !isName)) {
            return parts;
        }
        return domains === 0 || v.includes(';')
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
    // `s.as` is a domain. `S.A.S`, `s.r.l` and `b.v` are forms.
    return FORMS.has(part.toLowerCase().replace(/[.\s]/g, '')) && !/^[^\sA-Z.]+\.[^\sA-Z.]{2,}$/.test(part);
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
