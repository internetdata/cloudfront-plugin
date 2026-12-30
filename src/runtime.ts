import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { createCore, type Lookup } from '@internetdata/internetdata/middleware';
import * as z from 'zod/mini';

import { createClient, onceEach, reconnecting, resting } from '../lib/client.ts';
import { parseSettings, SETTINGS, type Settings } from '../lib/config.ts';

const USER_AGENT = 'internetdata-cloudfront/1.0.12';

// Lambda@Edge runs a function in every region from one in us-east-1, with no environment variables of its own, so its
// settings are the secret named as the function is.
const REGION = 'us-east-1';
const FRESH_MS = 5 * 60 * 1000;
// Long enough that a secret that can't be read doesn't hold up every request while it can't.
const RETRY_MS = 30 * 1000;
// Without any settings yet, everybody gets in, so a copy that is new asks again sooner.
const FIRST_RETRY_MS = 3 * 1000;
const SECRET_MS = 1500;
// Inside the 5 seconds CloudFront gives a function, with time left to answer in.
const LONGEST_LOOKUP_MS = 4000;
// As many answers as fit well inside the function's 128 MB, the longest a paid plan's.
const ANSWERS = 1000;

export const warn = onceEach((message) => console.warn(message));

export interface Runtime {
    settings?: Settings;
    /** Looks up an address, from what this copy of the function has seen where it can. */
    lookUp?: (address: string) => Promise<Lookup | undefined>;
}

interface Kept {
    secret?: string;
    runtime: Runtime;
    until: number;
}

let kept: Kept | undefined;
let secrets: SecretsManagerClient | undefined;

const secretShape = z.record(z.string(), z.string());

/** The settings in the secret, and a client for them, read again every five minutes. */
export async function currentRuntime(): Promise<Runtime> {
    if (kept !== undefined && Date.now() < kept.until) {
        return kept.runtime;
    }
    let secret: string | undefined;
    try {
        secret = await readSecret();
    } catch (err) {
        console.error('[internetdata] could not read the settings:', err);
        // The settings this copy last read stay in force. Without any, no one is checked.
        kept = { ...kept, runtime: kept?.runtime ?? {}, until: Date.now() + (kept?.secret === undefined ? FIRST_RETRY_MS : RETRY_MS) };
        return kept.runtime;
    }
    kept = {
        secret: secret,
        runtime: secret === kept?.secret ? kept.runtime : runtimeFor(secret),
        until: Date.now() + FRESH_MS,
    };
    return kept.runtime;
}

async function readSecret(): Promise<string> {
    const name = (process.env['AWS_LAMBDA_FUNCTION_NAME'] ?? '').replace(/^us-east-1\./, '');
    secrets ??= new SecretsManagerClient({ region: REGION, maxAttempts: 1 });
    // The client's own request timeout only logs, so the call is ended from here.
    const answer = await secrets.send(new GetSecretValueCommand({ SecretId: name }), {
        abortSignal: AbortSignal.timeout(SECRET_MS),
    });
    return answer.SecretString ?? '';
}

function runtimeFor(secret: string): Runtime {
    let env: Record<string, string>;
    try {
        env = secretShape.parse(JSON.parse(secret));
    } catch {
        warn('checking no one: the secret is not a list of settings, each a name and its text');
        return {};
    }
    const parsed = parseSettings(env);
    if (!parsed.ok) {
        warn(`checking no one until these are fixed: ${parsed.problems.join('; ')}`);
        return {};
    }
    const unknown = Object.keys(env).filter((name) => !SETTINGS.includes(name));
    if (unknown.length > 0) {
        warn(`the secret names ${unknown.join(', ')}, which is no setting, so it does nothing`);
    }
    // A lookup that is still going when CloudFront's time is up is frozen with the function, and never counts as failed.
    const settings = { ...parsed.settings, timeoutMs: Math.min(parsed.settings.timeoutMs, LONGEST_LOOKUP_MS) };
    const core = createCore<string>({
        client: createClient(settings, USER_AGENT, ANSWERS, resting(reconnecting(fetch))), timeoutMs: settings.timeoutMs, retries: 0,
        failClosed: settings.failClosed,
    }, (address) => address);
    return { settings: settings, lookUp: (address) => core.evaluate(address) };
}
