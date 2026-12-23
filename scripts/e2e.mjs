// What the built function answers inside AWS's own Lambda image: this script plays Secrets Manager, the InternetData API
// and CloudFront for it. node scripts/e2e.mjs <the function's invoke URL>
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const [invoke] = process.argv.slice(2);
const paid = JSON.parse(await readFile(new URL('../test/fixtures/paid.json', import.meta.url), 'utf8'));
const secret = { INTERNETDATA_API_KEY: 'test-key', INTERNETDATA_BASE_URL: 'http://stand-in:9002', BLOCK_COUNTRIES: 'CU' };
const asked = [];

function serve(port, answer) {
    createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk)).on('end', () => {
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(answer(req, body)));
        });
    }).listen(port);
}

serve(9001, (_req, body) => {
    asked.push(JSON.parse(body).SecretId);
    return { SecretString: JSON.stringify(secret) };
});
serve(9002, (req) => {
    const ip = decodeURIComponent(req.url.slice(1));
    return { ...paid, ip: ip, location: { ...paid.location, country: ip === '185.65.134.2' ? 'CU' : 'NL' } };
});

async function visit(ip) {
    const request = { clientIp: ip, method: 'GET', uri: '/', querystring: '', headers: { host: [{ key: 'Host', value: 'example.com' }] } };
    const event = JSON.stringify({ Records: [{ cf: { config: { eventType: 'viewer-request' }, request: request } }] });
    for (let i = 0; ; i++) {
        try {
            return await (await fetch(invoke, { method: 'POST', body: event })).json();
        } catch (err) {
            if (i === 50) {
                throw err;
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
    }
}

const through = await visit('185.65.134.1');
const visitor = JSON.parse(through.headers['x-internetdata'][0].value);
assert.deepEqual([through.uri, visitor.ip, visitor.matched], ['/', '185.65.134.1', false]);
const refused = await visit('185.65.134.2');
assert.deepEqual([refused.status, refused.body], ['403', '{"error":"access denied"}']);
assert.deepEqual(asked, ['internetdata'], 'the secret is named as the function is, less its region');
console.log('ok: in AWS\'s Lambda image, the function reads its secret, looks visitors up and refuses');
process.exit(0);
