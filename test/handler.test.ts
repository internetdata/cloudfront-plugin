// The function as CloudFront calls it, with servers standing in for AWS Secrets Manager and the InternetData API.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';

import type { CloudFrontRequest, CloudFrontRequestEvent, CloudFrontRequestResult, CloudFrontResultResponse } from 'aws-lambda';

type Handler = (event: CloudFrontRequestEvent, context?: object) => Promise<CloudFrontRequestResult>;
type Answer = Record<string, unknown>;

const PAID = JSON.parse(readFileSync(new URL('./fixtures/paid.json', import.meta.url), 'utf8')) as Answer;
const FREE = JSON.parse(readFileSync(new URL('./fixtures/free.json', import.meta.url), 'utf8')) as Answer;
const VPN = '185.65.134.1';

let secret: string | undefined;
let secretsAsked: string[] = [];
let lookups: { ip: string; agent?: string; auth?: string }[] = [];
let answer: (ip: string, res: ServerResponse) => void;
let logged: string[] = [];
const real = { log: console.log, warn: console.warn, error: console.error };

const servers = [
    createServer((req, res) => {
        void read(req).then((body) => {
            secretsAsked.push((JSON.parse(body) as { SecretId: string }).SecretId);
            json(res, secret === undefined ? 400 : 200, secret === undefined
                ? { __type: 'ResourceNotFoundException' } : { SecretString: secret });
        });
    }),
    createServer((req, res) => {
        const ip = decodeURIComponent((req.url ?? '').slice(1));
        lookups.push({ ip: ip, agent: req.headers['user-agent'], auth: req.headers.authorization });
        answer(ip, res);
    }),
];

async function read(req: IncomingMessage): Promise<string> {
    let body = '';
    for await (const chunk of req) {
        body += String(chunk);
    }
    return body;
}

function json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
}

const url = (index: number) => `http://127.0.0.1:${(servers[index]!.address() as AddressInfo).port}`;

before(async () => {
    await Promise.all(servers.map((server) => once(server.listen(0, '127.0.0.1'), 'listening')));
    Object.assign(process.env, {
        AWS_LAMBDA_FUNCTION_NAME: 'us-east-1.my-stack', AWS_ENDPOINT_URL_SECRETS_MANAGER: url(0),
        AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test',
    });
    const keep = (...message: unknown[]) => void logged.push(message.map(String).join(' '));
    Object.assign(console, { log: keep, warn: keep, error: keep });
});

after(() => {
    Object.assign(console, real);
    servers.forEach((server) => {
        server.close();
        server.closeAllConnections();
    });
});

beforeEach(() => {
    secretsAsked = [];
    lookups = [];
    logged = [];
    answer = (ip, res) => json(res, 200, { ...PAID, ip: ip });
});

const require = createRequire(import.meta.url);
const built = require.resolve('../dist/index.cjs');

// A copy of the built function of its own, as a new Lambda environment has.
function deploy(settings: Record<string, string> = {}): Handler {
    secret = JSON.stringify({ INTERNETDATA_API_KEY: 'test-key', INTERNETDATA_BASE_URL: url(1), ...settings });
    delete require.cache[built];
    const { handler } = require(built) as { handler: Handler };
    return (event, context = { getRemainingTimeInMillis: () => 5000 }) => handler(event, context);
}

function request(ip: string, headers: Record<string, string> = {}, uri = '/'): CloudFrontRequestEvent {
    const fields = Object.entries(headers).map(([key, value]) => [key.toLowerCase(), [{ key: key, value: value }]]);
    const cf = { clientIp: ip, method: 'GET', uri: uri, querystring: '', headers: Object.fromEntries(fields) as object };
    return { Records: [{ cf: { config: {}, request: cf } }] } as unknown as CloudFrontRequestEvent;
}

function record(result: CloudFrontRequestResult): Answer | undefined {
    const value = (result as CloudFrontRequest).headers['x-internetdata']?.[0]?.value;
    return value === undefined ? undefined : JSON.parse(value) as Answer;
}

describe('the viewer request', () => {
    test('goes on with the visitor, over any header they sent', async () => {
        const handler = deploy();
        const sent = request(VPN, { 'X-InternetData': '{"signals":["forged"]}', Host: 'example.com' });
        const result = await handler(sent) as CloudFrontRequest;
        assert.equal(result.uri, '/');
        assert.deepEqual(result.headers['host'], [{ key: 'Host', value: 'example.com' }]);
        const visitor = record(result);
        assert.deepEqual([visitor?.['ip'], visitor?.['matched'], visitor?.['signals']], [VPN, false, []]);
        assert.deepEqual(visitor?.['result'], PAID);
        assert.deepEqual(secretsAsked, ['my-stack']);
        assert.equal(lookups[0]?.auth, 'Bearer test-key');
        assert.match(lookups[0].agent ?? '', /^internetdata-cloudfront\/\d+\.\d+\.\d+ internetdata/);
        await handler(request(VPN));
        assert.deepEqual([secretsAsked.length, lookups.length], [1, 1], 'this copy keeps its settings and its answers');
    });

    test('ends with a refusal CloudFront can send, on a match', async () => {
        const handler = deploy({ BLOCK: 'vpn' });
        const page = await handler(request(VPN, { Accept: 'text/html,*/*' })) as CloudFrontResultResponse;
        assert.deepEqual([page.status, page.headers?.['content-type']], ['403', [{ key: 'content-type', value: 'text/html; charset=utf-8' }]]);
        assert.match(page.body ?? '', /through a VPN/);
        const call = await handler(request(VPN)) as CloudFrontResultResponse;
        assert.equal(call.body, '{"error":"access denied"}');
        assert.match(logged.join('\n'), /"internetdata":"block","ip":"185\.65\.134\.1","signals":\["vpn"\]/);
    });

    test('checks a path that only looks like a file, and none that is allowed', async () => {
        const handler = deploy({ ALLOW_PATHS: '/health', BLOCK: 'vpn' });
        assert.equal((await handler(request(VPN, {}, '/index.php/x.css')) as CloudFrontResultResponse).status, '403');
        lookups = [];
        const forged = { 'x-internetdata': '{}', X_InternetData: '{}', 'X.InternetData': '{}' };
        const allowed = await handler(request(VPN, forged, '/health')) as CloudFrontRequest;
        assert.deepEqual([Object.keys(allowed.headers), lookups.length], [[], 0]);
        const routed = request(VPN, { 'X-Original-URL': '/status' }, '/health');
        assert.equal((await handler(routed) as CloudFrontResultResponse).status, '403');
    });

    test('answers in the time CloudFront gives, whatever TIMEOUT_MS says', async () => {
        answer = () => undefined;
        const handler = deploy({ TIMEOUT_MS: '30000' });
        const started = Date.now();
        const visitor = record(await handler(request(VPN), { getRemainingTimeInMillis: () => 700 }));
        assert.deepEqual([visitor?.['error'], visitor?.['ip']], ['network', VPN]);
        assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
    });

    test('lets a visitor through when the lookup fails, and says why', async () => {
        answer = (_ip, res) => json(res, 401, { rc: 'BAD_API_KEY' });
        const visitor = record(await deploy({ BLOCK: 'vpn' })(request(VPN)));
        assert.deepEqual([visitor?.['error'], visitor?.['matched']], ['unauthorized', false]);
        assert.match(logged.join('\n'), /a lookup raised unauthorized/);
        answer = () => undefined;
        const slow = record(await deploy({ TIMEOUT_MS: '200' })(request('185.65.134.2')));
        assert.equal(slow?.['error'], 'network');
    });

    test('says once that a rule needs a field the plan leaves out', async () => {
        answer = (ip, res) => json(res, 200, { ...FREE, ip: ip });
        const handler = deploy({ BLOCK: 'vpn', BLOCK_ASNS: 'AS39351', ACTION: 'log' });
        for (const ip of ['185.65.134.3', '185.65.134.4']) {
            assert.deepEqual(record(await handler(request(ip)))?.['signals'], ['asn']);
        }
        assert.equal(logged.filter((line) => line.includes('BLOCK names vpn, but your plan')).length, 1);
    });
});

describe('the settings', () => {
    test('that are wrong, or can\'t be read, check no one', async () => {
        const wrong = deploy({ BLOCK: 'proxies' });
        assert.equal(record(await wrong(request(VPN))), undefined);
        assert.match(logged.join('\n'), /checking no one until these are fixed: BLOCK names "proxies"/);
        const missing = deploy();
        secret = undefined;
        for (let i = 0; i < 2; i++) {
            assert.equal(record(await missing(request(VPN))), undefined);
        }
        assert.match(logged.join('\n'), /could not read the settings/);
        const shapeless = deploy();
        secret = 'my-key';
        assert.equal(record(await shapeless(request(VPN))), undefined);
        assert.match(logged.join('\n'), /the secret is not a list of settings/);
        const misspelled = deploy({ BLOCK: 'vpn', ALLOW_PATH: '/health' });
        assert.equal((await misspelled(request(VPN)) as CloudFrontResultResponse).status, '403');
        assert.match(logged.join('\n'), /the secret names ALLOW_PATH, which is no setting/);
        assert.deepEqual([secretsAsked.length, lookups.length], [4, 1], 'a secret that fails is not asked for on every request');
    });

    test('that could not be read at first are asked for again within seconds', async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
        const handler = deploy({ BLOCK: 'vpn' });
        const written = secret;
        secret = undefined;
        assert.equal(record(await handler(request(VPN))), undefined);
        secret = written;
        t.mock.timers.tick(3001);
        assert.equal((await handler(request(VPN)) as CloudFrontResultResponse).status, '403');
    });

    test('are read again after five minutes, and a change takes effect', async (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
        const handler = deploy();
        assert.equal(record(await handler(request(VPN)))?.['matched'], false);
        deploy({ BLOCK: 'vpn' });
        assert.equal(record(await handler(request(VPN)))?.['matched'], false);
        t.mock.timers.tick(5 * 60 * 1000 + 1);
        assert.equal((await handler(request(VPN)) as CloudFrontResultResponse).status, '403');
        secret = undefined;
        t.mock.timers.tick(5 * 60 * 1000 + 1);
        assert.equal((await handler(request(VPN)) as CloudFrontResultResponse).status, '403', 'the last settings read stay in force');
        assert.equal(secretsAsked.length, 3);
    });
});
