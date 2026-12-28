import type { LookupResponse } from '@internetdata/internetdata';
import type { Lookup } from '@internetdata/internetdata/middleware';

import type { Verdict } from './rules.ts';

/** The request header each visitor's record reaches your site on. */
export const RECORD_HEADER = 'x-internetdata';

// Web servers refuse a longer header line by default (nginx and Apache at 8 KB), and with it the whole request.
const MAX_LENGTH = 7000;

// What a longer record leaves out, in this order: lists that can run long, and registry detail. One that is still too long
// keeps the flags and the two objects every answer has, whose texts are cut only where that is still too long.
const TRIMMED_FIRST = ['web', 'reverse_ip', 'hosted_domains', 'whois', 'rwhois', 'abuse'] as const satisfies
    (keyof LookupResponse)[];

/** What reaches your site in {@link RECORD_HEADER}, as JSON. */
export interface VisitorRecord {
    ip?: string;
    /** Whether the visitor matched your rules. With `ACTION` set to `log`, that is all that happened. */
    matched: boolean;
    /** What matched. */
    signals: string[];
    /** Why a visitor who would have matched was let through. */
    exempt?: string;
    /** Why the lookup failed, when it did. */
    error?: string;
    /** The API's answer as served, with the fields your plan includes. */
    result?: LookupResponse;
}

export function visitorRecord(lookup: Lookup, verdict: Verdict): VisitorRecord {
    return {
        ...(lookup.ip === undefined ? {} : { ip: lookup.ip }),
        matched: verdict.matched,
        signals: verdict.signals,
        ...(verdict.exempt === undefined ? {} : { exempt: verdict.exempt }),
        ...(lookup.error === undefined ? {} : { error: lookup.error.kind }),
        ...(lookup.result === undefined ? {} : { result: lookup.result.raw }),
    };
}

/**
 * Whether a request header is the record's, or reads as it at a server that takes one mark for another, as PHP does an
 * underscore and a dot, and lighttpd any mark at all. Every one a visitor sent has to go, which is what lets your site
 * trust the one it gets.
 */
export function isRecordHeader(name: string): boolean {
    return name.toLowerCase().replace(/[^a-z0-9]/g, '-') === RECORD_HEADER;
}

/** The headers without any copy of the record the visitor sent. */
export function withoutRecord(headers: Headers): Headers {
    const kept = new Headers(headers);
    for (const name of [...kept.keys()]) {
        if (isRecordHeader(name)) {
            kept.delete(name);
        }
    }
    return kept;
}

/** The record as a header's value: ASCII alone, and short enough for the server behind. */
export function headerValue(record: VisitorRecord): string {
    let value = asciiJson(record);
    if (record.result === undefined) {
        return value;
    }
    const result: Partial<LookupResponse> = { ...record.result };
    for (const key of TRIMMED_FIRST) {
        if (value.length <= MAX_LENGTH) {
            break;
        }
        delete result[key];
        value = asciiJson({ ...record, result: result });
    }
    if (value.length > MAX_LENGTH) {
        const { location, asn } = record.result;
        const flags = Object.fromEntries(Object.entries(result).filter(([key]) => key === 'ip' || key.startsWith('is_')));
        value = asciiJson({ ...record, result: { ...flags, location: location, asn: asn } });
        if (value.length > MAX_LENGTH) {
            value = asciiJson({ ...record, result: { ...flags, location: cut(location), asn: cut(asn) } });
        }
    }
    return value;
}

/**
 * The visitor behind a request, as your site's own code reads them. Answers `undefined` where no one was looked
 * up: an allowed address or path, or `FORWARD` set to `false`.
 */
export function readVisitor(headers: { get(name: string): string | null }): VisitorRecord | undefined {
    try {
        return JSON.parse(headers.get(RECORD_HEADER) ?? '') as VisitorRecord;
    } catch {
        return undefined;
    }
}

// A character past the first 65,536 is two units, and PHP refuses the whole header over half of one.
function cut(from: object): object {
    return Object.fromEntries(Object.entries(from).map(([key, value]: [string, unknown]) => (
        [key, typeof value === 'string' ? value.slice(0, 40).replace(/[\ud800-\udbff]$/, '') : value]
    )));
}

// A header value is bytes, so a city or a company named in another script travels as JSON's own escapes.
function asciiJson(value: object): string {
    const json = JSON.stringify(value);
    let out = '';
    for (let i = 0; i < json.length; i++) {
        const code = json.charCodeAt(i);
        out += code > 0x7e ? `\\u${code.toString(16).padStart(4, '0')}` : json.charAt(i);
    }
    return out;
}
