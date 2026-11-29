import { createHash } from 'node:crypto';

import { CLIENT_VERSION } from '../version';

export const CLIENT_HEADER = `activepieces/${CLIENT_VERSION}`;

export const READ_ONLY_MESSAGE =
  'This Becda API key is read-only. It can run "Predict" and "Get Status", but not "Learn" or "Roll Back". Use a read/write key in the Becda connection.';

/** What the connection holds. The tenant comes only from here, never from an action input. */
export interface BecdaAuth {
  apiKey: string;
  tenantId: string;
  baseUrl: string;
}

type Json = Record<string, unknown>;

export interface RequestOptions {
  body?: Json;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

/** An error that keeps the HTTP status and the Becda error code. */
export class BecdaApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'BecdaApiError';
    this.status = status;
    this.code = code;
  }
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Activepieces gives the connection value as `{ type, props: {...} }` in actions
 * and as the plain props in `validate`. This accepts both.
 */
export function authProps(auth: unknown): BecdaAuth {
  const value = isObject(auth) && isObject(auth['props']) ? auth['props'] : auth;
  const p = isObject(value) ? value : {};
  return {
    apiKey: String(p['apiKey'] ?? '').trim(),
    tenantId: String(p['tenantId'] ?? '').trim(),
    baseUrl: String(p['baseUrl'] ?? '').trim(),
  };
}

/**
 * Test-only switch: extra host names (comma-separated) that may use plain http, for example
 * `host.docker.internal` when Activepieces runs in Docker against a local Becda API.
 * Never set it in production.
 */
export const ALLOW_HTTP_HOSTS_ENV = 'BECDA_TEST_ALLOW_HTTP_HOSTS';

/** Plain http is allowed only for localhost, 127.0.0.1 and ::1 (and the test-only hosts above). */
function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  const extra = String(process.env[ALLOW_HTTP_HOSTS_ENV] ?? '')
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(h);
}

/** The base URL without a trailing slash. Only https, except for a local test server. */
export function baseUrlOf(auth: BecdaAuth): string {
  const base = (auth.baseUrl || 'https://api.becda.com').replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new BecdaApiError(`The Base URL "${base}" is not a valid URL.`, 0);
  }
  const ok = url.protocol === 'https:' || (url.protocol === 'http:' && isLocalHost(url.hostname));
  if (!ok) {
    throw new BecdaApiError(
      `The Base URL must start with https:// (plain http is allowed only for localhost). Got "${base}".`,
      0,
    );
  }
  return base;
}

/** Sorted-key JSON, so the same body always gives the same text. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Idempotency key for a step: the flow run ID plus a hash of the request body.
 * A retried step in the same run sends the same key, so the server returns the same job.
 */
export function defaultIdempotencyKey(runId: unknown, body: Json): string {
  const hash = createHash('sha256').update(stableJson(body)).digest('hex').slice(0, 32);
  const run = String(runId ?? '').trim() || 'norun';
  return `ap-${run}-${hash}`.slice(0, 200);
}

/** Maps a v2 error `{"error":{"code","message"}}` to a BecdaApiError. */
export function apiError(status: number, body: Json): BecdaApiError {
  const err = isObject(body['error']) ? body['error'] : undefined;
  const code = err && typeof err['code'] === 'string' ? err['code'] : undefined;
  const serverMessage = err && typeof err['message'] === 'string' ? err['message'] : undefined;
  if (status === 403 && code === 'read_only_key') {
    return new BecdaApiError(`${READ_ONLY_MESSAGE} (HTTP 403, read_only_key)`, status, code);
  }
  const text = serverMessage ?? `The Becda API answered with HTTP ${status}.`;
  const suffix = code ? ` (HTTP ${status}, ${code})` : ` (HTTP ${status})`;
  return new BecdaApiError(text + suffix, status, code);
}

/** Calls `/v2/tenants/{tenant}/<path>` and returns the JSON body, or throws a BecdaApiError. */
export async function becdaRequest(
  authValue: unknown,
  method: 'GET' | 'POST',
  path: string,
  options: RequestOptions = {},
): Promise<Json> {
  const auth = authProps(authValue);
  if (!auth.apiKey || !auth.tenantId) {
    throw new BecdaApiError('The Becda connection needs an API key and a tenant ID.', 0);
  }
  const base = baseUrlOf(auth);
  const url = `${base}/v2/tenants/${encodeURIComponent(auth.tenantId)}/${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${auth.apiKey}`,
        'X-Becda-Client': CLIENT_HEADER,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers ?? {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      // Never follow a redirect: the Bearer key must not be sent to another address.
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 60000),
    });
  } catch (error) {
    throw new BecdaApiError(`Could not reach the Becda API at ${base}: ${(error as Error).message}`, 0);
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    const to = response.headers.get('location');
    throw new BecdaApiError(
      `The Becda API answered with a redirect (HTTP ${response.status}${to ? ` to ${to}` : ''}). Redirects are not followed, so the API key is not sent elsewhere. Check the Base URL.`,
      response.status,
      'redirect',
    );
  }
  const text = await response.text();
  let body: unknown = {};
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }
  const json = isObject(body) ? body : {};
  if (response.status < 200 || response.status >= 300) throw apiError(response.status, json);
  return json;
}

export interface WaitOptions {
  pollIntervalSeconds: number;
  timeoutSeconds: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls `/jobs/{id}` until the job is done or failed, or the timeout passes. */
export async function waitForJob(authValue: unknown, jobId: string, wait: WaitOptions): Promise<Json> {
  const sleep = wait.sleep ?? defaultSleep;
  const now = wait.now ?? Date.now;
  const deadline = now() + wait.timeoutSeconds * 1000;
  for (;;) {
    const job = await becdaRequest(authValue, 'GET', `jobs/${encodeURIComponent(jobId)}`);
    if (job['status'] === 'done') return job;
    if (job['status'] === 'failed') {
      throw apiError(500, { error: isObject(job['error']) ? job['error'] : {} });
    }
    if (now() >= deadline) {
      throw new BecdaApiError(
        `The Becda job ${jobId} did not finish within ${wait.timeoutSeconds} seconds. It keeps running on the server. Raise "Timeout (Seconds)" or turn off "Wait for Completion".`,
        0,
      );
    }
    await sleep(Math.max(0, wait.pollIntervalSeconds * 1000));
  }
}

/** Reads the "Fields" input, which may arrive as an object or as JSON text. */
export function parseFields(value: unknown): Json {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('"Fields" is not valid JSON.');
    }
  }
  if (!isObject(parsed)) {
    throw new Error('"Fields" must be a JSON object, for example {"supplier": "T12"}.');
  }
  return parsed;
}

/**
 * The API wants the date as YYYYMMDD. Digit-only text becomes a number, an ISO date
 * (2026-11-28 or 2026-11-28T10:00:00Z) is cut to its date part, and empty means today (UTC).
 */
export function normalizeDate(value: unknown, today: Date = new Date()): number | string {
  if (value === undefined || value === null || String(value).trim() === '') {
    const y = today.getUTCFullYear();
    const m = String(today.getUTCMonth() + 1).padStart(2, '0');
    const d = String(today.getUTCDate()).padStart(2, '0');
    return Number(`${y}${m}${d}`);
  }
  const s = String(value).trim();
  if (/^\d{8}$/.test(s)) return Number(s);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return Number(s.slice(0, 10).replace(/-/g, ''));
  return s;
}

/** Adds a key only when the value is a non-empty string (or any other non-null value). */
export function withOptional(body: Json, key: string, value: unknown): void {
  if (typeof value === 'string') {
    if (value.trim() !== '') body[key] = value.trim();
  } else if (value !== undefined && value !== null) {
    body[key] = value;
  }
}
