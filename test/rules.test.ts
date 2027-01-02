// The settings, the rules and what they send on, against answers as the API serves them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { InternetData, InternetDataError } from '@internetdata/internetdata';
import { createCore, type Lookup } from '@internetdata/internetdata/middleware';

import { inRanges, parseRange } from '../lib/address.ts';
import { createClient, reconnecting, resting } from '../lib/client.ts';
import { isAllowed, parseSettings, type Env, type Settings } from '../lib/config.ts';
import { isUnseen, LOOK_ALIKES } from '../lib/looks.ts';
import { headerValue, readVisitor, visitorRecord, withoutRecord } from '../lib/record.ts';
import { refusal } from '../lib/refusal.ts';
import { judge } from '../lib/rules.ts';

type Answer = Record<string, unknown>;

// A VPN server's answer on a paid plan, and the same address's on the free plan.
const PAID = JSON.parse(readFileSync(new URL('./fixtures/paid.json', import.meta.url), 'utf8')) as Answer;
const FREE = JSON.parse(readFileSync(new URL('./fixtures/free.json', import.meta.url), 'utf8')) as Answer;

function settings(env: Env = {}): Settings {
    const parsed = parseSettings({ INTERNETDATA_API_KEY: 'test-key', ...env });
    assert.ok(parsed.ok, parsed.ok ? '' : parsed.problems.join());
    return parsed.settings;
}

function problems(env: Env): string[] {
    const parsed = parseSettings({ INTERNETDATA_API_KEY: 'test-key', ...env });
    return parsed.ok ? [] : parsed.problems;
}

async function answered(answer: Answer): Promise<Lookup> {
    const client = new InternetData({
        apiKey: 'test-key', retries: 0, fetch: () => Promise.resolve(Response.json(answer)),
    });
    return { ip: String(answer['ip']), result: await client.lookup(String(answer['ip'])), blocked: false };
}

async function verdict(answer: Answer, env: Env) {
    const warnings: string[] = [];
    const found = judge(await answered(answer), settings(env), (message) => warnings.push(message));
    return { ...found, warnings: warnings };
}

describe('settings', () => {
    test('default to tagging every visitor and refusing no one', () => {
        const s = settings();
        assert.deepEqual([s.block, s.blockCountries, s.allowCountries, s.blockAsns, s.blockCompanies], [[], [], [], [], []]);
        assert.deepEqual([s.action, s.failClosed, s.forward, s.timeoutMs, s.cacheTtl], ['block', false, true, 2500, 3600]);
    });

    test('read lists in any spacing and case', () => {
        const s = settings({
            BLOCK: ' VPN,tor  hosting ', BLOCK_COUNTRIES: 'cu, IR', BLOCK_ASNS: 'AS9009, 14061 as9009',
            BLOCK_COMPANIES: 'example.com; Example Hosting Inc ;', ACTION: 'LOG', FAIL_CLOSED: 'True',
        });
        assert.deepEqual(s.block, ['vpn', 'tor', 'hosting']);
        assert.deepEqual(s.blockCountries, ['CU', 'IR']);
        assert.deepEqual(s.blockAsns, [9009, 14061]);
        assert.deepEqual(s.blockCompanies, ['example.com', 'Example Hosting Inc']);
        assert.deepEqual([s.action, s.failClosed], ['log', true]);
    });

    test('name each value that is wrong', () => {
        assert.match(problems({ INTERNETDATA_API_KEY: '' }).join(), /^INTERNETDATA_API_KEY is not set$/);
        assert.match(problems({ BLOCK: 'vpn,proxy' }).join(), /^BLOCK names "proxy"/);
        for (const url of ['https://user:secret@example.com', 'https://user:se/cret@example.com', 'user:secret@example.com']) {
            assert.equal(problems({ INTERNETDATA_BASE_URL: url }).join(),
                'INTERNETDATA_BASE_URL holds a user name or a password, which a lookup cannot send');
        }
        assert.equal(problems({ INTERNETDATA_BASE_URL: 'https://example.com/@us/api' }).join(),
            'INTERNETDATA_BASE_URL has an @ in its path, which a lookup cannot send');
        assert.equal(settings({ INTERNETDATA_BASE_URL: 'https://@api.example.com' }).baseUrl, 'https://@api.example.com');
        // The host of this one is `alice`, so the message mustn't lead to a URL that sends the key there.
        assert.equal(problems({ INTERNETDATA_BASE_URL: 'https://alice:123/456@api.example.com' }).join(),
            'INTERNETDATA_BASE_URL has an @ in its path, which a lookup cannot send');
        assert.match(problems({ INTERNETDATA_API_KEY: '\u201ckey\u201d' }).join(), /^INTERNETDATA_API_KEY holds a character/);
        assert.match(problems({ BLOCK_COUNTRIES: 'Cuba' }).join(), /^BLOCK_COUNTRIES names "Cuba"/);
        assert.match(problems({ ALLOW_COUNTRIES: 'uk' }).join(), /^ALLOW_COUNTRIES names "uk".*: Britain's is GB$/);
        assert.match(problems({ BLOCK_COMPANIES: 'example.com, Example Inc' }).join(), /separate each company with a semicolon, or end it/);
        assert.match(problems({ BLOCK_ASNS: 'AS0' }).join(), /^BLOCK_ASNS names "AS0"/);
        assert.match(problems({ BLOCK_ASNS: '4294967296' }).join(), /^BLOCK_ASNS names/);
        assert.match(problems({ ACTION: 'challenge' }).join(), /^ACTION is "challenge", not block or log$/);
        assert.match(problems({ ALLOW_IPS: '10.0.0.0/33' }).join(), /^ALLOW_IPS names/);
        assert.match(problems({ ALLOW_PATHS: 'health' }).join(), /^ALLOW_PATHS names "health"/);
        assert.match(problems({ TIMEOUT_MS: '5' }).join(), /^TIMEOUT_MS is "5"/);
        assert.match(problems({ BLOCK_COUNTRIES: 'CU', ALLOW_COUNTRIES: 'US' }).join(), /both set/);
        assert.equal(problems({ BLOCK: 'x', ACTION: 'y' }).length, 2);
    });

    test('take a company whose name holds a comma', () => {
        const named = (text: string) => settings({ BLOCK_COMPANIES: text }).blockCompanies;
        assert.deepEqual(named('example.com; Amazon.com, Inc.'), ['example.com', 'Amazon.com, Inc.']);
        assert.deepEqual(named('Amazon.com, Inc.;'), ['Amazon.com, Inc.']);
        assert.deepEqual(named('Example.com, S.R.L'), ['Example.com', 'S.R.L']);
        assert.deepEqual(named('Example.com, S.R.L;'), ['Example.com, S.R.L']);
        assert.deepEqual(named('example.com, example.net, S.R.L; example.org'), ['example.com', 'example.net', 'S.R.L', 'example.org']);
        assert.deepEqual(named('s.as, example.com; example.net'), ['s.as', 'example.com', 'example.net']);
        for (const form of ['s.r.l', 's.p.a', 's.a', 'b.v', 's.r.l.']) {
            assert.deepEqual(named(`Example Hosting, ${form}`), [`Example Hosting, ${form}`]);
        }
        assert.deepEqual(named('Example Hosting, Inc.'), ['Example Hosting, Inc.']);
        assert.deepEqual(named('example.com; Example Hosting, Inc. ;example.net'), ['example.com', 'Example Hosting, Inc.', 'example.net']);
        assert.deepEqual(named('example.com, example.net'), ['example.com', 'example.net']);
    });

    test('a header that can change the path leaves only the address exemption', () => {
        const s = settings({ ALLOW_IPS: '203.0.113.7', ALLOW_PATHS: '/webhooks/' });
        for (const name of ['X-Original-URL', 'X-Rewrite-Url', 'X_Original_Url', 'x.rewrite.url', 'Script_Name', 'Path_Info', 'X-Script-Name']) {
            assert.equal(isAllowed(s, '203.0.113.8', '/webhooks/live', ['Host', name]), false, name);
            assert.equal(isAllowed(s, '203.0.113.7', '/webhooks/live', [name]), true, name);
        }
        assert.equal(isAllowed(s, '203.0.113.8', '/webhooks/live', ['X-Original-URL-Note']), true);
    });

    test('leave listed addresses, ranges and paths alone', () => {
        const s = settings({ ALLOW_IPS: '203.0.113.7, 198.51.100.0/24 2001:db8::/32', ALLOW_PATHS: '/webhooks/,/robots.txt' });
        for (const ip of ['203.0.113.7', '198.51.100.9', '2001:db8::1', '::ffff:203.0.113.7']) {
            assert.equal(isAllowed(s, ip, '/', []), true, ip);
        }
        for (const ip of ['203.0.113.8', '2001:db9::1', undefined, 'nonsense']) {
            assert.equal(isAllowed(s, ip, '/', []), false, ip);
        }
        assert.equal(isAllowed(s, '203.0.113.8', '/webhooks/stripe', []), true);
        const out = [
            '/webhook', '/webhooks/../admin', '/webhooks//../admin', '/webhooks/..%2Fadmin', '/webhooks/..%252Fadmin',
            '/webhooks/%2e%2e/admin', '/webhooks/..\\admin', '/webhooks/..;/admin', '/admin?/webhooks/',
            '/webhooks/#/../../admin', '/webhooks/..%3f', '/webhooks/%2e%09%2e/admin', '/webhooks/.%0A.%2Fadmin', '/webhooks/..%00/admin',
            '/webhooks/%2%09e%2%09e/admin', '/webhooks/..%00x', '/webhooks/.\t./admin',
            '/webhooks/%252e%252e%00x', '/webhooks/%2%00e%2%00e/admin', '/webhooks/%2%00e%2%00e%2500x', '/webhooks/%2%00e%2%00e%00x',
            '/webhooks/..%20x', '/webhooks/..%7f/admin',
            // Spellings of a dot or a slash that some older servers still read, in any round of decoding.
            '/webhooks/%u002e%u002e/admin', '/webhooks/..%u002Fadmin', '/webhooks/%c0%ae%c0%ae/admin', '/webhooks/..%c1%9cadmin',
            '/webhooks/..%e0%80%afadmin', '/webhooks/..%f0%80%80%afadmin', '/webhooks/%25c0%25ae%25c0%25ae/admin',
            '/webhooks/..%25u002Fadmin', '/webhooks/%c%000%ae%c0%ae/admin', '/webhooks/%%00u002e%u002e/admin',
            '/webhooks/%u0%0902e%u002e/admin', '/webhooks/%2%00e%c0%2%00e/admin', '/webhooks/..%e0%2580%25afadmin',
            '/webhooks/..%25e0%80%afadmin', '/webhooks/..%f8%80%80%80%afadmin', '/webhooks/..%fc%80%80%80%80%afadmin',
            '/webhooks/.%09.%00x', '/webhooks/..\0x', '/webhooks/..%f0%2580%2580%25afadmin',
            '/webhooks/%ef%bc%8e%ef%bc%8e/admin', '/webhooks/..%ef%bc%8fadmin', '/webhooks/..%ef%bc%bcadmin',
            '/webhooks/..%25ef%25bc%258fadmin', '/webhooks/%e0%40%ae%e0%40%ae/admin', '/webhooks/..%c0\xafadmin',
            '/webhooks/%e2%80%a5/admin', '/webhooks/..%e2%88%95admin', '/webhooks/%ef%b9%92%ef%b9%92/admin',
            '/webhooks/..%ef%bc%852fadmin',
            '/webhooks/%ef%b8%b0/admin', '/webhooks/%25%ef%bc%92e%25%ef%bc%92e/admin', '/webhooks/..%c2%a5admin',
            '/webhooks/..%ef%bc%9b/admin', '/webhooks/..%cd%be/admin', '/webhooks/%e0%00%ae%e0%00%ae/admin',
            '/webhooks/\uff0e\uff0e/admin', '/webhooks/..%uff0fadmin',
            '/webhooks/..%c1%1cadmin', '/webhooks/x%c1%1c..%c1%1c..%c1%1cadmin', '/webhooks/%f0%00%00%ae%f0%00%00%ae/admin',
            '/webhooks/%e0%00%80%ae%e0%00%80%ae/admin', '/webhooks/.%ff./admin', '/webhooks/..%ff/admin', '/webhooks/.%c2./admin',
            '/webhooks/..%ef%00%bc%8fadmin', '/webhooks/..%u00a5admin', '/webhooks/..%c0%qfadmin', '/webhooks/%c0%qe%c0%qe/admin',
            '/webhooks/..%ef%b8%94/admin', '/webhooks/%25%c2%b2e%25%c2%b2e/admin', '/webhooks/%ef%bc%85u002e%ef%bc%85u002e/admin',
            '/webhooks/..%ef%bf%a5admin', '/webhooks/%252525252e%252525252e/admin',
            '/webhooks/..%u00c0%u00afadmin', '/webhooks/..%u012fadmin', '/webhooks/..%e0%80%qfadmin', '/webhooks/%1u%1u/admin',
            '/webhooks/.%ed%a0%80./admin', '/webhooks/.%f4%90%80%80./admin', '/webhooks/.%c2%00%af./admin', '/webhooks/.%e2%80%8b./admin', '/webhooks/.%c2%ad./admin', '/webhooks/.%ef%bb%bf./admin',
            // A run of invisible characters, a control byte decoded before the byte in front of it, a first byte with
            // another's behind it, and look-alikes of the letters an old decoder counts on to.
            `/webhooks/..%fc${'%c2%ad'.repeat(200)}/admin`, '/webhooks/x%25c1%1c..%25c1%1c..%25c1%1cadmin',
            '/webhooks/%c0%c0%ae%c0%c0%ae/admin', '/webhooks/.%ef%b8%8f./admin', '/webhooks/..%25%e2%91%b3/admin',
            '/webhooks/%c0%25%ef%bd%91e%c0%25%ef%bd%91e/admin', '/webhooks/%e2%85%9f../admin',
            `/webhooks/${'a'.repeat(5000)}/../../admin`,
            '/webhooks/.%udb40%udc01./admin', '/webhooks/%c0%ff%ae%c0%ff%ae/admin', `/webhooks/%20${'a'.repeat(20_000)}`,
            // Half of a character past U+FFFF, both kinds of byte that a server may drop, and one it reads the path no further than.
            '/webhooks/.%ud841./admin', '/webhooks/%c0%c0%ff%ae%c0%c0%ff%ae/admin', '/webhooks/%c0%f8%ae%c0%f8%ae/admin',
            '/webhooks/%u00c0%u00c0%u00ae%u00c0%u00c0%u00ae/admin', '/webhooks/..%E9admin', '/webhooks/..\u00a5admin',
            '/webhooks/%u00c0%ud841%u00ae%u00c0%ud841%u00ae/admin', '/webhooks/%u00c0%u00ae%u00c0%u00ae%ud841x',
            '/webhooks/.%80.%E9admin', '/webhooks/%80..%E9admin', '/webhooks/..%80admin',
            '/webhooks/.%C2.%E9admin', '/webhooks/%E9..%E9admin', '/webhooks/.%E2%80.%E9admin', '/webhooks/%80.%80.%E9admin',
            '/webhooks/%e0%40%ae%e0%40%ae%c0admin', '/webhooks/%F8.%F8.%F5admin',
            '/webhooks/%F5.%F5.%FFadmin', '/webhooks/%uff0e%uff0e%ud83d%ude00admin', '/webhooks/%c0%ae%c0%ae%e0%41%a1admin',
            '/webhooks/%E9.%E9.%FFadmin', '/webhooks/%F8.%F8.%FFadmin',
            '/webhooks/%c0%ae%c0%ae%c0%c0admin', '/webhooks/.%ud841%udc41./admin', '/webhooks/..%ud83d%ude00admin',
            '/webhooks/%u00c0%ud841%udc41%u00ae%u00c0%ud841%udc41%u00ae/admin',
            '/webhooks/%u00ef%ud841%udc41%u00bc%u008e%u00ef%ud841%udc41%u00bc%u008e/admin',
            '/webhooks/%uff0e%ud83d%ude00%uff0e/admin',
            `/webhooks/%20${'a'.repeat(130_000)}`, `/webhooks/${'\u65e5'.repeat(50_000)}`,
        ];
        for (const path of out) {
            assert.equal(isAllowed(s, '203.0.113.8', path, []), false, path);
            assert.equal(isAllowed(s, '203.0.113.8', `https://example.com${path}`, []), false, path);
        }
        for (const path of ['/webhooks/a.b..c', '/webhooks/group%2Fproject', '/webhooks/x?next=/../admin', '/webhooks/a%00b', '/webhooks/Q3%20.%20final.pdf',
            '/webhooks/100%25', '/webhooks/caf%C3%A9', '/webhooks/%e0%a4%a8%f0%9f%98%80',
            '/webhooks/%e0%a4%b9', '/webhooks/%f0%9f%98%80', '/webhooks/%25E6%2597%25A5', '/webhooks/10%25de.png',
            '/webhooks/100%25%20des.pdf', '/webhooks/%e2%80%a6', '/webhooks/caf\u00e9',
            '/webhooks/50%ef%bc%85.pdf', '/webhooks/2026%ef%bc%8f12.pdf', '/webhooks/1%e2%81%842.png',
            '/webhooks/%ef%bc%91%ef%bc%8e%e3%81%af.pdf', '/webhooks/f%FCr', '/webhooks/voil%E0', '/webhooks/sch%f6n',
            '/webhooks/100%25%20feedback.pdf', '/webhooks/5%c2%a5.html', '/webhooks/%c2%bd.pdf', '/webhooks/%E0%20la%20carte.pdf', '/webhooks/%C0%20propos.pdf',
            '/webhooks/.well-known/x', '/webhooks/r%25C3%25A9sum%25C3%25A9.pdf', '/webhooks/caf%25E9.pdf',
            '/webhooks/l%25u2019%25E9t%25E9.pdf', '/webhooks/x%25E9y%25z%u00e9w.pdf', '/webhooks/x%25y%u00e9z%C0w.pdf',
            '/webhooks/d%25E9j%25E0%2520vu%2520%25u20AC%2520no%25EBl.pdf',
            `/webhooks/${'a'.repeat(5000)}`,
            '/webhooks/.%E9t%E9/x.pdf', '/webhooks/%C9.%20Dupont.pdf', '/webhooks/50%25if.%20b.pdf',
            '/webhooks/%ud83d%ude00.%ud83d%ude00', '/webhooks/%ud83d%ude00./x.pdf', '/webhooks/a/.%ud83d%ude00/x',
            '/webhooks/%C0.%C1.%C8.pdf', '/webhooks/%C9.%C9.%C9tude.pdf',
            '/webhooks/%ud83d%ude00.%ud83d%ude00.%ud83d%ude00x.pdf',
            '/webhooks/%8A.%8A.%8Akoda.pdf', '/webhooks/%B2.%B2.%B2%E2%E0%ED.pdf',
            '/webhooks/5%C2%A5.%20Sale.pdf', '/webhooks/.%20notes.txt', '/webhooks/%u042E%u0410%u0420.pdf',
            `/webhooks/${'aB3-'.repeat(1500)}%3D%3D`,
            `/webhooks/${'d%25E9j%25E0%2520vu%2520%25u20AC%2520'.repeat(12)}.pdf`]) {
            assert.equal(isAllowed(s, '203.0.113.8', path, []), true, path);
            assert.equal(isAllowed(s, '203.0.113.8', `https://example.com${path}`, []), true, path);
        }
    });

    test('know every character that Unicode folds to ASCII, and every one that shows nothing', () => {
        const windows: Record<string, string> = { '\u2044': '/', '\u2215': '/', '\u2216': '\\', '\u00a5': '\\', '\u20a9': '\\' };
        const wrong: string[] = [];
        // The table is Unicode 17's: an older Node.js lacks some of its letters, and a newer one may fold more.
        const newer = Number.parseFloat(process.versions['unicode'] ?? '') > 17;
        for (let code = 0x80; code <= 0x10ffff; code++) {
            const letter = String.fromCodePoint(code);
            if (/\P{Assigned}/u.test(letter) && !/\p{Default_Ignorable_Code_Point}/u.test(letter)) {
                continue;
            }
            const text = letter.normalize('NFKC').replace(/[\u2044\u2215\u2216\u00a5\u20a9]/g, (slash) => windows[slash]!).toLowerCase();
            if ((LOOK_ALIKES.get(letter) !== (/^[\0-\x7f]+$/.test(text) ? text : undefined) && (LOOK_ALIKES.has(letter) || !newer))
                || isUnseen(letter) !== /[\p{Default_Ignorable_Code_Point}\x80-\x9f]/u.test(letter)) {
                wrong.push(code.toString(16));
            }
        }
        assert.deepEqual(wrong, []);
    });

    test('look up a step out right after an allowed path that ends in a name', () => {
        const s = settings({ ALLOW_PATHS: '/assets' });
        for (const path of ['/assets../admin', '/assets..%2Fadmin', '/assets%2e%2e/admin', '/assets/../admin', '/assets..',
            '/assets-v2../admin', '/assets/img../admin', '/assets/img%2e%2e/admin', '/assets/img..;/admin',
            '/assets/img..%E9/admin', '/assets-v2..%80/admin', '/assets/img.%80./admin', '/assets/img..%00x', '/assets/img.%80.%00x', '/assets/img%2e%2e%2500x',
            '/assets/img%c0%ae%c0%ae%00x', '/assets/img%ef%bc%8e%ef%bc%8e%00x', '/assets/img%e2%80%a5%00x', '/assets/img%25%32%65%25%32%65%00x', '/assets/img..\0x']) {
            assert.equal(isAllowed(s, '203.0.113.8', path, []), false, path);
        }
        for (const path of ['/assets', '/assets/app.js', '/assets-v2/app.js', '/assets.json', '/assets/caf%C3%A9.png',
            '/assets/wait.../a', '/assets/hm..%20a.txt', '/assets/a..b/c', '/assets/a%00b']) {
            assert.equal(isAllowed(s, '203.0.113.8', path, []), true, path);
        }
    });

    test('look up a step out that an allowed path ending in a dot begins', () => {
        const s = settings({ ALLOW_PATHS: '/files/., /files/%u002e, /files/%252e, /files/v1.' });
        for (const path of [
            '/files/.%00x', '/files/.%2500x', '/files/%u002e%00x',
            '/files/%u002e%ud83d%ude00/secret', '/files/.%ud83d%ude00/secret', '/files/..%00x',
            '/files/..%20x', '/files/../admin', '/files/%2e./admin',
            '/files/.%C0%80x', '/files/.%80%00x', '/files/.%20%00x', '/files/.%E2%80%8B%00x',
            '/files/.%20%2500x', '/files/.%2520%00x', '/files/%252e%00x', '/files/.%F0%80%80%80x', '/files/.%u0100x', '/files/.%C0%2580x',
            '/files/%u002e%c0%ae%00x',
            '/files/..',
        ]) {
            assert.equal(isAllowed(s, '203.0.113.8', path, []), false, path);
        }
        const encoded = settings({ ALLOW_PATHS: '/files/%2e,/docs%2F.' });
        for (const path of ['/files/%2e.%00x', '/docs%2F..%20x']) {
            assert.equal(isAllowed(encoded, '203.0.113.8', path, []), false, path);
        }
        assert.equal(isAllowed(settings({ ALLOW_PATHS: '/files/%252e' }), '203.0.113.8', '/files/%252e%252e%2500x', []), false);
        for (const path of ['/files/.a/%C9./x.pdf', '/files/v1.2/%C9./x.pdf', '/files/.htaccess', '/files/.%20notes.txt', '/files/.%20off%25.txt', '/files/.well-known/x', '/files/...x']) {
            assert.equal(isAllowed(s, '203.0.113.8', path, []), true, path);
        }
    });

    test('read a path that nobody could read through quickly', () => {
        const s = settings({ ALLOW_PATHS: '/webhooks/' });
        for (const run of ['%c2%ad', '%u0000', '%00', '%c0%ff%00%e9%25', '%u00c0%ff%c0']) {
            const start = performance.now();
            isAllowed(s, '203.0.113.8', `/webhooks/%fc${run.repeat(200)}`, []);
            assert.ok(performance.now() - start < 1000, `${run} took ${performance.now() - start} ms`);
        }
        const start = performance.now();
        isAllowed(s, '203.0.113.8', `/webhooks/a${'%u002e'.repeat(5000)}`, []);
        assert.ok(performance.now() - start < 1000, `a run of dots took ${performance.now() - start} ms`);
    });
});

describe('ranges', () => {
    test('hold the addresses in them, IPv4-mapped ones included', () => {
        const held = [
            ['10.0.0.0/8', '10.255.255.255'], ['0.0.0.0/0', '203.0.113.7'], ['203.0.113.7', '203.0.113.7'],
            ['203.0.113.7/24', '203.0.113.200'], ['2001:db8::/32', '2001:DB8:ffff::1'], ['::/0', '2001:db8::1'],
            ['::1', '0:0:0:0:0:0:0:1'], ['2001:db8::1:0:0:1', '2001:db8:0:0:1::1'], ['10.0.0.0/8', '::ffff:10.1.2.3'],
            ['::ffff:10.0.0.0/104', '10.1.2.3'], ['::ffff:a00:0/104', '10.1.2.3'], ['64:ff9b::/96', '64:ff9b::1.2.3.4'],
        ];
        for (const [range = '', address = ''] of held) {
            assert.equal(inRanges(address, [parseRange(range)!]), true, `${address} in ${range}`);
        }
        const outside = [
            ['10.0.0.0/8', '11.0.0.0'], ['203.0.113.7/31', '203.0.113.8'], ['2001:db8::/32', '2001:db9::'],
            ['0.0.0.0/0', '2001:db8::1'], ['::/0', '10.0.0.1'], ['10.0.0.0/8', 'nonsense'],
        ];
        for (const [range = '', address = ''] of outside) {
            assert.equal(inRanges(address, [parseRange(range)!]), false, `${address} in ${range}`);
        }
    });

    test('are nothing else', () => {
        const wrong = [
            '', '/', '10.0.0', '10.0.0.256', '010.0.0.1', '10.0.0.0/33', '10.0.0.0/', '10.0.0.0/8/8', '10.0.0.0/-1', ':', ':::',
            '1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7:8::', '2001:db8::/129', '2001:dg8::1', '::ffff:1.2.3',
            '::ffff:10.0.0.0/95', 'example.com',
        ];
        for (const text of wrong) {
            assert.equal(parseRange(text), undefined, text);
        }
    });
});

describe('rules', () => {
    test('match each signal by its flag', async () => {
        const flags = {
            vpn: 'is_vpn', tor: 'is_tor', pubproxy: 'is_pubproxy', resproxy: 'is_resproxy', mobproxy: 'is_mobproxy',
            dcproxy: 'is_dcproxy', ispproxy: 'is_ispproxy', hosting: 'is_hosting', relay: 'is_relay', smtp: 'is_smtp',
        };
        const none = Object.fromEntries(Object.values(flags).map((flag) => [flag, false]));
        for (const [signal, flag] of Object.entries(flags)) {
            const hit = await verdict({ ...PAID, ...none, [flag]: true }, { BLOCK: signal });
            assert.deepEqual([hit.matched, hit.signals], [true, [signal]], signal);
            const miss = await verdict({ ...PAID, ...none }, { BLOCK: signal });
            assert.deepEqual([miss.matched, miss.signals], [false, []], signal);
        }
    });

    test('judge a privacy relay as a relay, never as the hosting network it runs on or a proxy it is seen in', async () => {
        const relay = {
            ...PAID, is_vpn: false, is_relay: true, is_hosting: true, is_pubproxy: true, is_resproxy: true,
            is_mobproxy: true, is_dcproxy: true, is_ispproxy: true,
        };
        const others = 'hosting,pubproxy,resproxy,mobproxy,dcproxy,ispproxy';
        assert.equal((await verdict(relay, { BLOCK: others })).matched, false);
        assert.deepEqual((await verdict(relay, { BLOCK: `${others},relay` })).signals, ['relay']);
        assert.deepEqual((await verdict({ ...relay, is_vpn: true }, { BLOCK: `${others},vpn` })).signals, ['vpn']);
    });

    test('match by country, and never where it is unknown', async () => {
        const unknown = { ...PAID, location: { ...PAID['location'] as Answer, country: '' } };
        assert.deepEqual((await verdict(FREE, { BLOCK_COUNTRIES: 'NL' })).signals, ['country']);
        assert.equal((await verdict(FREE, { BLOCK_COUNTRIES: 'CU' })).matched, false);
        assert.deepEqual((await verdict(FREE, { ALLOW_COUNTRIES: 'US,CA' })).signals, ['country']);
        assert.equal((await verdict(FREE, { ALLOW_COUNTRIES: 'NL' })).matched, false);
        assert.equal((await verdict(unknown, { ALLOW_COUNTRIES: 'US' })).matched, false);
        assert.equal((await verdict(unknown, { BLOCK_COUNTRIES: 'NL' })).matched, false);
    });

    test('match by network on the free plan', async () => {
        assert.deepEqual((await verdict(FREE, { BLOCK_ASNS: 'AS39351' })).signals, ['asn']);
        assert.equal((await verdict(FREE, { BLOCK_ASNS: 'AS3935' })).matched, false);
    });

    test('match a company by its domain or its whole name', async () => {
        for (const named of ['31173.se', '31173 services netherlands']) {
            assert.deepEqual((await verdict(PAID, { BLOCK_COMPANIES: named })).signals, ['company'], named);
        }
        assert.equal((await verdict(PAID, { BLOCK_COMPANIES: '31173 Services' })).matched, false);
    });

    test('say when names with commas alone between them are read as one company', async () => {
        for (const named of ['Example Inc, Acme Inc', 'Example, Acme, Initech', 'Example Hosting, Inc., Acme']) {
            assert.match((await verdict(PAID, { BLOCK_COMPANIES: named })).warnings.join(), /reads ".*" as one company/, named);
        }
        const clear = [
            'Example Inc', 'Example Hosting, Inc.', 'Example Co., Ltd.', 'Example, S.A.', 'example.com, example.net',
            'Example Inc; Acme Inc', 'Example, Acme;',
        ];
        for (const named of clear) {
            assert.deepEqual((await verdict(PAID, { BLOCK_COMPANIES: named })).warnings, [], named);
        }
    });

    test('never match a field the plan leaves out, and say so', async () => {
        const vpn = await verdict(FREE, { BLOCK: 'vpn,tor' });
        assert.deepEqual([vpn.matched, vpn.warnings.length], [false, 1]);
        assert.match(vpn.warnings[0] ?? '', /BLOCK names vpn.*isVpn/);
        const company = await verdict(FREE, { BLOCK_COMPANIES: 'example.com' });
        assert.deepEqual([company.matched, company.warnings.length], [false, 1]);
        assert.match(company.warnings[0] ?? '', /BLOCK_COMPANIES is set.*company/);
    });

    test('spare a bot whose operator vouches for its address', async () => {
        const crawler = {
            ...PAID, is_bot: true, bot: { provider: 'google', provider_name: 'Google', agents: ['Googlebot'], verified: true },
        };
        const found = await verdict(crawler, { BLOCK: 'vpn,hosting', BLOCK_COUNTRIES: 'NL', BLOCK_ASNS: '39351' });
        assert.deepEqual([found.matched, found.signals, found.exempt], [false, [], 'verified-bot']);
    });

    test('name the rules that can refuse a search engine, where the plan names no bots', async () => {
        const { bot: _, ...nameless } = PAID;
        for (const env of [{ BLOCK: 'hosting' }, { ALLOW_COUNTRIES: 'NL' }]) {
            assert.match((await verdict(nameless, env)).warnings.join(), /which crawlers are genuine.*ALLOW_IPS/);
            assert.deepEqual((await verdict(PAID, env)).warnings, []);
        }
        assert.deepEqual((await verdict(nameless, { BLOCK: 'vpn', BLOCK_COUNTRIES: 'CU' })).warnings, []);
    });

    test('let a visitor through when the lookup fails, unless FAIL_CLOSED, and leave the log to the SDK', () => {
        const failed = (kind: 'unauthorized' | 'quota_exceeded'): Lookup => (
            { ip: '185.65.134.1', error: new InternetDataError(kind, 'no such key'), blocked: false }
        );
        const said: string[] = [];
        const warn = (message: string) => void said.push(message);
        assert.deepEqual(judge(failed('unauthorized'), settings({ BLOCK: 'vpn' }), warn), { matched: false, signals: [] });
        assert.deepEqual(
            judge(failed('quota_exceeded'), settings({ FAIL_CLOSED: 'true' }), warn), { matched: true, signals: ['unavailable'] },
        );
        assert.deepEqual(said, []);
    });

    test('say that a base URL answers every lookup as a bad request, but not for a zone, which a visitor can write', () => {
        const said: string[] = [];
        const answer = (ip: string, status: number) => judge(
            { ip: ip, error: new InternetDataError('bad_request', 'no', status), blocked: false },
            settings({ BLOCK: 'vpn' }), (message) => void said.push(message),
        );
        assert.deepEqual(answer('fe80::1%x', 400), { matched: false, signals: [] });
        answer('185.65.134.1', 404);
        assert.deepEqual(said, []);
        answer('185.65.134.1', 400);
        assert.equal(said.length, 1);
        assert.match(said[0]!, /answered with 400.*INTERNETDATA_BASE_URL/);
    });

    test('match nothing on a private address, as in local development', async () => {
        const local = await new InternetData({ apiKey: 'test-key' }).lookup('127.0.0.1');
        const all = settings({
            BLOCK: 'vpn,hosting', ALLOW_COUNTRIES: 'US', BLOCK_ASNS: '1', BLOCK_COMPANIES: 'example.com',
        });
        assert.deepEqual(
            judge({ ip: '127.0.0.1', result: local, blocked: false }, all, assert.fail), { matched: false, signals: [] },
        );
    });
});

describe('lookups', () => {
    test('rest once three in a row found no API, and one asks again when a rest ends', async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: 0 });
        let sent = 0;
        let next = () => Promise.reject<Response>(new Error('down'));
        const send = resting(() => {
            sent++;
            return next();
        });
        for (let i = 0; i < 5; i++) {
            await assert.rejects(send('https://api.example/185.65.134.1'));
        }
        assert.equal(sent, 3);
        t.mock.timers.tick(30_001);
        await Promise.allSettled([1, 2, 3].map(() => send('https://api.example/185.65.134.1')));
        assert.equal(sent, 4, 'one of three at once asks after a rest');
        t.mock.timers.tick(30_001);
        next = () => Promise.resolve(new Response('', { status: 503 }));
        assert.equal((await send('https://api.example/185.65.134.1')).status, 503);
        await assert.rejects(send('https://api.example/185.65.134.1'), 'a server error is an outage too');
        t.mock.timers.tick(30_001);
        next = () => Promise.resolve(new Response('', { status: 429, headers: { 'retry-after': '1' } }));
        for (let i = 0; i < 5; i++) {
            assert.equal((await send('https://api.example/185.65.134.1')).status, 429);
        }
        assert.equal(sent, 10, 'an answer, one that asks for a pause included, is no outage');
        next = () => Promise.resolve(new Response('<html>maintenance</html>'));
        for (let i = 0; i < 3; i++) {
            assert.equal(await (await send('https://api.example/185.65.134.1')).text(), '<html>maintenance</html>');
        }
        await assert.rejects(send('https://api.example/185.65.134.1'), 'an error page is an outage too');
        t.mock.timers.tick(30_001);
        next = () => Promise.resolve(new Response(new ReadableStream({ pull: (c) => c.error(new Error('cut off')) })));
        for (let i = 0; i < 2; i++) {
            await assert.rejects(send('https://api.example/185.65.134.1'));
        }
        assert.equal(sent, 14, 'and so are headers with no answer behind them');
        t.mock.timers.reset();
    });

    test('are refused again without a call for half a minute, once the key or the quota was', async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: 0 });
        for (const status of [401, 403, 429]) {
            let sent = 0;
            const send = resting(() => {
                sent++;
                return Promise.resolve(Response.json({ rc: 'NO' }, { status: status }));
            });
            for (let i = 0; i < 3; i++) {
                const response = await send('https://api.example/185.65.134.1');
                assert.deepEqual([response.status, await response.json()], [status, { rc: 'NO' }]);
            }
            assert.equal(sent, 1, String(status));
            t.mock.timers.tick(30_001);
            await send('https://api.example/185.65.134.1');
            assert.equal(sent, 2, String(status));
        }
        const pages = [new Response('<h1>Forbidden</h1>', { status: 403 }), Response.json({ is_vpn: false })];
        const behind = resting(() => Promise.resolve(pages.shift()!));
        assert.deepEqual([(await behind('https://api.example/a')).status, (await behind('https://api.example/b')).status], [403, 200],
            'a gateway\'s own page is one lookup\'s alone');
        let asked = 0;
        const walled = resting(() => {
            asked++;
            return Promise.resolve(new Response('<h1>Forbidden</h1>', { status: 403 }));
        });
        for (let i = 0; i < 5; i++) {
            await walled('https://api.example/a').catch(() => undefined);
        }
        assert.equal(asked, 3, 'and one that answers every lookup with it is an outage');
        t.mock.timers.reset();
    });

    test('while they rest, an address with a kept answer is still judged, and a failed one still named', async () => {
        let up = true;
        const client = createClient(settings(), 'test/1', 10, resting(() => (
            up ? Promise.resolve(Response.json(PAID)) : Promise.reject(new Error('down'))
        )));
        const core = createCore<string>({ client: client, retries: 0, onWarn: () => undefined }, (address) => address);
        await core.evaluate('185.65.134.1');
        up = false;
        for (const ip of ['8.8.8.1', '8.8.8.2', '185.65.134.1', '8.8.8.3', '8.8.8.4']) {
            await core.evaluate(ip);
        }
        const kept = await core.evaluate('185.65.134.1');
        assert.deepEqual(judge(kept!, settings({ BLOCK: 'vpn' }), assert.fail).signals, ['vpn']);
        const failed = await core.evaluate('8.8.8.5');
        assert.deepEqual([failed?.ip, failed?.error?.kind], ['8.8.8.5', 'network']);
    });
});

describe('a connection', () => {
    test('that was closed over a pause is made anew, once, and never past the time limit', async () => {
        let sent = 0;
        const failing = (times: number) => reconnecting(() => (
            ++sent <= times ? Promise.reject(new TypeError('other side closed')) : Promise.resolve(Response.json(PAID))
        ));
        assert.equal((await failing(1)('https://api.example/185.65.134.1')).status, 200);
        assert.equal(sent, 2);
        sent = 0;
        await assert.rejects(failing(9)('https://api.example/185.65.134.1'), /other side closed/);
        assert.equal(sent, 2);
        sent = 0;
        await assert.rejects(failing(9)('https://api.example/185.65.134.1', { signal: AbortSignal.abort() }));
        assert.equal(sent, 1);
    });
});

describe('the header', () => {
    test('takes the place of any a visitor sent, spelled as a server might read it', () => {
        const sent = new Headers({
            'X-InternetData': 'a', 'X_InternetData': 'b', 'X.InternetData': 'c', 'X~InternetData': 'd', 'X!InternetData': 'e',
            'x-internetdata-note': 'f', accept: '*/*',
        });
        assert.deepEqual([...withoutRecord(sent).keys()], ['accept', 'x-internetdata-note']);
    });

    test('carries the answer as served, in ASCII alone', async () => {
        const answer = { ...PAID, location: { ...PAID['location'] as Answer, city: 'S\u00e3o Paulo' } };
        const value = headerValue(visitorRecord(await answered(answer), { matched: true, signals: ['vpn'] }));
        assert.match(value, /^[\x20-\x7e]+$/);
        const read = JSON.parse(value) as { ip: string; signals: string[]; result: Answer };
        assert.deepEqual([read.ip, read.signals], ['185.65.134.1', ['vpn']]);
        assert.deepEqual(read.result, answer);
        assert.deepEqual(readVisitor(new Headers({ 'x-internetdata': value })), read);
        assert.equal(readVisitor(new Headers()), undefined);
        assert.equal(readVisitor(new Headers({ 'x-internetdata': 'forged' })), undefined);
    });

    test('drops long lists before it outgrows a server\'s header limit, never the flags', async () => {
        const service = {
            port: 443, tls_ok: true, session_ok: true, status_code: 200, server: 'nginx', location: '',
            title: 'A page title of ordinary length', cert_subject_cn: 'example.com', cert_subject_o: '',
            cert_issuer_dn: 'C=US, O=Google Trust Services, CN=WR2', cert_browser_trusted: true, tls_version: 'TLSv1.3',
            first_seen: '2026-09-27', last_seen: '2026-12-11',
        };
        const busy = { ...PAID, web: Array.from({ length: 40 }, (_, i) => ({ ...service, port: 8000 + i })) };
        const value = headerValue(visitorRecord(await answered(busy), { matched: false, signals: [] }));
        assert.ok(value.length <= 7000, String(value.length));
        const read = JSON.parse(value) as { result: Answer };
        assert.equal('web' in read.result, false);
        assert.deepEqual([read.result['is_vpn'], read.result['is_web']], [true, PAID['is_web']]);
        assert.deepEqual(read.result['asn'], PAID['asn']);
        const wordy = { ...PAID, company: { ...PAID['company'] as Answer, name: '\u682a'.repeat(1500) } };
        const flags = headerValue(visitorRecord(await answered(wordy), { matched: true, signals: ['vpn'] }));
        assert.ok(flags.length <= 7000, String(flags.length));
        const kept = JSON.parse(flags) as { signals: string[]; result: Answer };
        assert.deepEqual([kept.signals, kept.result['is_vpn'], 'company' in kept.result], [['vpn'], true, false]);
        assert.deepEqual([kept.result['location'], kept.result['asn']], [PAID['location'], PAID['asn']], 'every answer has both');
        const long = (from: unknown) => Object.fromEntries(Object.entries(from as Answer)
            .map(([key, value]) => [key, typeof value === 'string' ? '\u682a'.repeat(1500) : value]));
        const huge = { ...wordy, location: long(PAID['location']), asn: long(PAID['asn']) };
        assert.ok(headerValue(visitorRecord(await answered(huge), { matched: true, signals: ['vpn'] })).length <= 7000);
        const named = { ...wordy, asn: { ...PAID['asn'] as Answer, name: 'A network with a name of more than forty characters' } };
        const uncut = JSON.parse(headerValue(visitorRecord(await answered(named), { matched: false, signals: [] }))) as { result: Answer };
        assert.deepEqual(uncut.result['asn'], named.asn, 'a name is cut only where the rest is still too long');
        const split = { ...huge, asn: { ...PAID['asn'] as Answer, name: 'x'.repeat(39) + '\u{20bb7}'.repeat(1500) } };
        const cut = JSON.parse(headerValue(visitorRecord(await answered(split), { matched: false, signals: [] }))) as { result: { asn: Answer } };
        assert.equal(cut.result.asn['name'], 'x'.repeat(39), 'never half of a character');
    });
});

describe('a refusal', () => {
    test('is a page for a browser and JSON for anything else', () => {
        const html = refusal('text/html,*/*', '185.65.134.1', ['vpn', 'dcproxy']);
        assert.deepEqual([html.status, html.headers['content-type']], [403, 'text/html; charset=utf-8']);
        assert.match(html.body, /through a VPN or through a proxy\. Turn it off and reload the page\./);
        assert.match(html.body, /185\.65\.134\.1/);
        const json = refusal('application/json', undefined, ['vpn']);
        assert.deepEqual([json.status, JSON.parse(json.body)], [403, { error: 'access denied' }]);
    });

    test('says why in words, and escapes yours', () => {
        const body = (signals: string[], message?: string) => refusal('text/html', undefined, signals, message).body;
        assert.match(body(['country']), /isn&#39;t available in your country/);
        assert.match(body(['asn']), /doesn&#39;t accept connections from the network you&#39;re on/);
        assert.match(body(['hosting']), /from a hosting or cloud network\.</);
        assert.match(body(['unavailable']), /Try again in a minute/);
        assert.match(body(['unavailable'], 'Turn your VPN off.'), /Try again in a minute/);
        assert.match(body(['vpn'], '<b>No</b>'), /&#60;b&#62;No&#60;\/b&#62;/);
    });
});
