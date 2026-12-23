/** An address, or a range of them: a number, and how many of its leading bits count. */
export interface Range {
    family: 4 | 6;
    value: bigint;
    prefix: number;
}

/** An address (`203.0.113.7`) or a range (`2001:db8::/32`), or `undefined` for anything else. */
export function parseRange(text: string): Range | undefined {
    const [address = '', bits, ...rest] = text.split('/');
    const parsed = parseAddress(address);
    if (parsed === undefined || rest.length > 0 || (bits !== undefined && !/^\d{1,3}$/.test(bits))) {
        return undefined;
    }
    // An IPv4-mapped range counts its bits from the start of the IPv6 address.
    const mapped = parsed.family === 4 && address.includes(':');
    const width = parsed.family === 4 ? 32 : 128;
    const prefix = bits === undefined ? width : Number(bits) - (mapped ? 96 : 0);
    return prefix >= 0 && prefix <= width ? { ...parsed, prefix: prefix } : undefined;
}

/** Whether an address is in any of the ranges. */
export function inRanges(address: string, ranges: Range[]): boolean {
    const parsed = ranges.length === 0 ? undefined : parseAddress(address);
    return parsed !== undefined && ranges.some((range) => {
        const rest = BigInt((range.family === 4 ? 32 : 128) - range.prefix);
        return range.family === parsed.family && range.value >> rest === parsed.value >> rest;
    });
}

// An IPv4-mapped IPv6 address is the IPv4 address it carries.
function parseAddress(text: string): Omit<Range, 'prefix'> | undefined {
    const four = parseFour(text);
    if (four !== undefined) {
        return { family: 4, value: four };
    }
    const six = parseSix(text);
    if (six === undefined) {
        return undefined;
    }
    return six >> 32n === 0xffffn ? { family: 4, value: six & 0xffff_ffffn } : { family: 6, value: six };
}

function parseFour(text: string): bigint | undefined {
    const parts = text.split('.');
    if (parts.length !== 4 || !parts.every((part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)) {
        return undefined;
    }
    return parts.reduce((value, part) => value << 8n | BigInt(part), 0n);
}

function parseSix(text: string): bigint | undefined {
    const [, head, tail] = /^(.*:)([^:]*\.[^:]*)$/.exec(text) ?? [];
    if (head !== undefined && tail !== undefined) {
        // An IPv4 address at the end stands for the last two groups.
        const four = parseFour(tail);
        return four === undefined
            ? undefined
            : parseSix(`${head}${(four >> 16n).toString(16)}:${(four & 0xffffn).toString(16)}`);
    }
    const halves = text.split('::').map((half) => (half === '' ? [] : half.split(':')));
    const [before = [], after = []] = halves;
    const missing = 8 - before.length - after.length;
    if (halves.length > 2 || (halves.length === 2 ? missing < 1 : missing !== 0)) {
        return undefined;
    }
    const groups = [...before, ...Array<string>(missing).fill('0'), ...after];
    return groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))
        ? groups.reduce((value, group) => value << 16n | BigInt(`0x${group}`), 0n)
        : undefined;
}
