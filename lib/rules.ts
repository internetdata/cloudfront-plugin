import type { Result } from '@internetdata/internetdata';
import {
    matchesCondition, missingMembers, type BlockCondition, type Lookup,
} from '@internetdata/internetdata/middleware';

import type { Settings, Signal } from './config.ts';

/** What the rules made of one visitor. */
export interface Verdict {
    /** Whether the visitor matched a rule. */
    matched: boolean;
    /**
     * What matched: a signal `BLOCK` names, `country`, `asn` or `company`, or `unavailable` when the
     * lookup failed while `FAIL_CLOSED` is true.
     */
    signals: string[];
    /** Why a visitor who would have matched was let through. */
    exempt?: 'verified-bot';
}

/**
 * Judge one visitor's lookup against the settings. `warn` hears of a rule on a field the answer lacks because your plan
 * doesn't include it, which never matches; a lookup that failed is the SDK's to log, bar a bad request. A bot whose operator vouches for its
 * address is never refused for where it comes from: search engines crawl from hosting networks, and from one country.
 * Where the plan doesn't say who they are, `warn` hears of a rule that can catch them.
 */
export function judge(lookup: Lookup, settings: Settings, warn: (message: string) => void): Verdict {
    const result = lookup.result;
    if (result === undefined) {
        // The SDK keeps quiet, since a visitor can cause one elsewhere. Here the address is the platform's own, bar where the
        // app runs off its platform and takes it from the visitor, who writes what they like in a zone (`fe80::1%x`).
        if (lookup.error?.kind === 'bad_request' && lookup.error.status !== 404 && !lookup.ip?.includes('%')) {
            warn(`a lookup was answered with ${lookup.error.status ?? 'nothing we can read'}, which the API never does to an `
                + 'address, so no one is being checked: is INTERNETDATA_BASE_URL right?');
        }
        return settings.failClosed
            ? { matched: true, signals: ['unavailable'] }
            : { matched: false, signals: [] };
    }
    if (result.isBogon !== true && result.bot === undefined
        && (settings.block.includes('hosting') || settings.allowCountries.length > 0)) {
        warn('your plan\'s answers don\'t say which crawlers are genuine, so BLOCK\'s hosting and ALLOW_COUNTRIES can '
            + 'refuse a search engine: name its ranges in ALLOW_IPS');
    }
    const signals: string[] = [];
    for (const signal of settings.block) {
        const term = termFor(signal, result);
        if (term !== null && matches(term, result, `BLOCK names ${signal}`, warn)) {
            signals.push(signal);
        }
    }
    if (inCountries(result, settings)) {
        signals.push('country');
    }
    if (settings.blockAsns.length > 0
        && matches({ asn: { asn: settings.blockAsns } }, result, 'BLOCK_ASNS is set', warn)) {
        signals.push('asn');
    }
    if (settings.blockCompanies.length > 0) {
        const named = settings.blockCompanies;
        if (settings.joinedCompanies !== undefined) {
            warn(`BLOCK_COMPANIES reads "${settings.joinedCompanies}" as one company: put a semicolon between two, or `
                + 'after it if it is one name');
        }
        const term = [{ company: { domain: named } }, { company: { name: named } }];
        if (matches(term, result, 'BLOCK_COMPANIES is set', warn)) {
            signals.push('company');
        }
    }
    if (signals.length > 0 && result.bot?.verified === true) {
        return { matched: false, signals: [], exempt: 'verified-bot' };
    }
    return { matched: signals.length > 0, signals: signals };
}

function matches(
    term: BlockCondition | BlockCondition[], result: Result, rule: string, warn: (message: string) => void,
): boolean {
    // Private and reserved addresses are answered by the SDK itself, with nothing to match.
    if (result.isBogon === true) {
        return false;
    }
    const gaps = missingMembers(term, result);
    if (gaps.length > 0) {
        warn(`${rule}, but your plan's answers don't include ${gaps.join(', ')}, so it never matches`);
        return false;
    }
    return matchesCondition(term, result);
}

// Many addresses of iCloud Private Relay and company gateways are on hosting networks or seen in proxy pools as well, so
// neither counts against a relay: `relay` alone says what becomes of its people.
const NOT_FOR_RELAYS: ReadonlySet<Signal> = new Set(['hosting', 'pubproxy', 'resproxy', 'mobproxy', 'dcproxy', 'ispproxy']);

function termFor(signal: Signal, result: Result): BlockCondition | null {
    if (result.isRelay === true && NOT_FOR_RELAYS.has(signal)) {
        return null;
    }
    switch (signal) {
    case 'vpn':
        return { isVpn: true };
    case 'tor':
        return { isTor: true };
    case 'pubproxy':
        return { isPubproxy: true };
    case 'resproxy':
        return { isResproxy: true };
    case 'mobproxy':
        return { isMobproxy: true };
    case 'dcproxy':
        return { isDcproxy: true };
    case 'ispproxy':
        return { isIspproxy: true };
    case 'hosting':
        return { isHosting: true };
    case 'relay':
        return { isRelay: true };
    case 'smtp':
        return { isSmtp: true };
    }
}

// A visitor whose country is unknown matches neither list.
function inCountries(result: Result, settings: Settings): boolean {
    const country = result.location?.country ?? '';
    if (country === '') {
        return false;
    }
    if (settings.allowCountries.length > 0) {
        return !settings.allowCountries.includes(country);
    }
    return settings.blockCountries.includes(country);
}
