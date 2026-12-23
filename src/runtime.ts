import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { createCore, type Core } from '@internetdata/internetdata/middleware';
import * as z from 'zod/mini';

import { createClient, onceEach } from '../lib/client.ts';
import { parseSettings, type Settings } from '../lib/config.ts';

const USER_AGENT = 'internetdata-cloudfront/1.0.0';

// Lambda@Edge runs a function in every region from one in us-east-1, with no environment variables of its own, so its
// settings are the secret named as the function is.
const REGION = 'us-east-1';
const FRESH_MS = 5 * 60 * 1000;
// Long enough that a secret that can't be read doesn't hold up every request while it can't.
const RETRY_MS = 30 * 1000;

export const warn = onceEach((message) => console.warn(message));

export interface Runtime {
    settings?: Settings;
    /** Looks up an address. Its client holds the answers this copy of the function has seen. */
    core?: Core<string>;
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
        kept = { ...kept, runtime: kept?.runtime ?? {}, until: Date.now() + RETRY_MS };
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
    secrets ??= new SecretsManagerClient({
        region: REGION, maxAttempts: 1, requestHandler: { connectionTimeout: 1000, requestTimeout: 1500 },
    });
    const answer = await secrets.send(new GetSecretValueCommand({ SecretId: name }));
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
    const settings = parsed.settings;
    const client = createClient(settings, USER_AGENT);
    return {
        settings: settings,
        core: createCore<string>({ client: client, timeoutMs: settings.timeoutMs, retries: 0 }, (address) => address),
    };
}
