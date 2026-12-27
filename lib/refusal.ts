/** A refusal, for the platform's own kind of response. */
export interface Refusal {
    status: number;
    headers: Record<string, string>;
    body: string;
}

// How a refusal names each signal, and whether it is something the visitor can turn off.
const LABELS: Record<string, { phrase: string; off: boolean }> = {
    vpn: { phrase: 'through a VPN', off: true },
    tor: { phrase: 'through Tor', off: true },
    pubproxy: { phrase: 'through a proxy', off: true },
    resproxy: { phrase: 'through a proxy', off: true },
    mobproxy: { phrase: 'through a proxy', off: true },
    dcproxy: { phrase: 'through a proxy', off: true },
    ispproxy: { phrase: 'through a proxy', off: true },
    relay: { phrase: 'through a privacy relay such as iCloud Private Relay', off: true },
    hosting: { phrase: 'from a hosting or cloud network', off: false },
    smtp: { phrase: 'from a mail server', off: false },
};

/** What a refused visitor gets: a page for a browser, a line of JSON for anything else. */
export function refusal(
    accept: string | null | undefined, ip: string | undefined, signals: string[], message?: string,
): Refusal {
    if (!(accept ?? '').includes('text/html')) {
        return {
            status: 403,
            headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
            body: '{"error":"access denied"}',
        };
    }
    return {
        status: 403,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        // Your own sentence is for whoever matched, not for somebody no answer came for.
        body: page(signals.includes('unavailable') ? UNAVAILABLE : message ?? defaultMessage(signals), ip),
    };
}

const UNAVAILABLE = 'This site couldn\'t check your connection just now. Try again in a minute.';

function defaultMessage(signals: string[]): string {
    if (signals.length === 1 && signals[0] === 'country') {
        return 'This site isn\'t available in your country.';
    }
    const labels = signals.map((s) => LABELS[s]).filter((l) => l !== undefined);
    if (labels.length === 0) {
        return 'This site doesn\'t accept connections from the network you\'re on.';
    }
    const off = labels.some((l) => l.off) ? ' Turn it off and reload the page.' : '';
    return `This site doesn't accept connections ${joinOr([...new Set(labels.map((l) => l.phrase))])}.${off}`;
}

function joinOr(items: string[]): string {
    if (items.length <= 1) {
        return items.join('');
    }
    return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

function page(text: string, ip: string | undefined): string {
    const address = ip === undefined ? '' : `<p class="details">Your IP address: <code>${escaped(ip)}</code></p>`;
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Access denied</title>
<style>
:root { color-scheme: light dark; --fg: #1b1f24; --muted: #5b6470; --bg: #ffffff; --line: #d9dee4; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6e9ed; --muted: #9aa4af; --bg: #14171b; --line: #2b3138; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, sans-serif; }
main { max-width: 34rem; margin: 12vh auto; padding: 0 16px; }
h1 { font-size: 1.6rem; line-height: 1.25; margin: 0 0 1rem; }
code { font-size: 0.92em; overflow-wrap: anywhere; }
.details { color: var(--muted); font-size: 0.9rem; border-top: 1px solid var(--line); padding-top: 1rem; }
</style>
</head>
<body><main>
<h1>Access denied</h1>
<p>${escaped(text)}</p>
${address}
</main></body>
</html>
`;
}

function escaped(text: string): string {
    return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
