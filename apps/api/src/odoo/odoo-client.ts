/**
 * Client of the Odoo `/api/call` gateway, speaking exactly the app's protocol (APP src/core/services/odoo-api.ts
 * `performCall`, `createRequestBody`, `createHeaders`; contract in odoo-contract.ts):
 *
 *   POST {ODOO_URL}/api/call   {jsonrpc:'2.0', params:{publickey, callname, data}}   Authorization: <secret key>
 *   data += lang ('ar_EG' | 'en_US'), schema_version '1.0', platform '' (the app's browser value), device_token
 *   → HTTP 200 {result: {code, status:'success'|'error', message, error_key, data}} or a JSON-RPC {error}
 *
 * The gateway has no callname allowlist (01 §B.1): this client is that allowlist (05 §3). Odoo commits whatever a
 * handler wrote before it failed (01 §B.1), so on a write call a transport failure OR an error envelope is
 * `inDoubt`: re-read state before any retry. Pattern and transport safety (no redirects, size cap, timeouts, secret
 * kept out of logs) from ECMS Pro apps/api/src/modules/lms/lms-client.ts.
 */
import { inspect } from 'node:util';
import { z } from 'zod';
import { readCapped, SizeError } from '../core/http/read-capped.js';

/** Every callname the BFF may send (02-parity-matrix). Add one here only together with the route that needs it. */
export const ODOO_CALLS = [
  // identity
  'device_id', 'registration_start', 'registration_resume', 'registration_send_otp', 'registration_verify_otp',
  'registration_save_step', 'registration_send_extra_mobile_otp', 'registration_verify_extra_mobile_otp',
  'registration_complete', 'resolve_moodle_credentials', 'finalize_moodle_credentials', 'forgot_password_start',
  'forgot_password_phones', 'forgot_password_send_otp', 'forgot_password_verify_otp', 'forgot_password_reset',
  'change_password', 'account_phones', 'account_add_phone_send_otp', 'account_add_phone_verify', 'device_change_send_otp', 'device_change_verify_otp', 'update_profile_image',
  // registration lookups (APP account-address.ts, account-education-information.ts, parent-account-information.ts)
  'get_countries', 'get_country_states', 'get_education_options', 'get_education_children', 'get_relation_options',
  // catalog
  'get_courses_subscription_info', 'get_course_subscription_info', 'get_course_subscription_status',
  // the website's public catalog (mf_lms_exam_web, 03 D4): not an app call
  'get_web_catalog',
  // commerce
  'add_cart_line', 'update_cart_line', 'remove_cart_line', 'get_cart_summary', 'checkout_cart',
  'select_payment_method', 'init_cart_payment', 'activate_coupon_code', 'get_cart', 'clear_cart',
  // a write: it stamps the poll, asks Fawry for up to 20 s, then settles and enrols (mf_lms_cart_payment_call_handler.py
  // :282-348), so it gets the write timeout and a lost answer is in doubt
  'poll_cart_payment',
  // up to ~60 s of Fawry requests (mf_lms_cart_payment_call_handler.py:468-516), committed only at the end (:518-544):
  // it gets 75 s; past that, the cart route reads the cart's state (get_cart)
  'cancel_cart_payment',
  // the result page's Try again (APP result.ts retry :209-231); its new draft cancels every other active cart, so the
  // route refuses it while one is locked (mf_mobile_app_cart cart.py:274-293)
  'recreate_cart',
  // wallet: the wallet page's balance (APP pay-wallet-confirm.ts :50-73); it writes nothing (mf_ewallet_call_handler.py :46-94)
  'get_wallet_summary',
] as const;
export type OdooCallName = (typeof ODOO_CALLS)[number];

/** Calls that never change state. Every other call is treated as a write (in doubt on failure): the safe default. */
const READ_CALLS: ReadonlySet<OdooCallName> = new Set([
  'get_countries', 'get_country_states', 'get_education_options', 'get_education_children', 'get_relation_options', 'registration_resume', 'forgot_password_phones', 'account_phones', 'get_courses_subscription_info',
  'get_course_subscription_info', 'get_course_subscription_status', 'get_cart_summary', 'get_web_catalog', 'get_cart',
  // Odoo only reads in it (mf_lms_cart_call_handler.py:351-397)
  'checkout_cart', 'get_wallet_summary',
]);
export const isWriteCall = (c: OdooCallName): boolean => !READ_CALLS.has(c);

/** APP odoo-contract.ts ODOO_SCHEMA_VERSION */
export const ODOO_SCHEMA_VERSION = '1.0';

export interface OdooCallContext {
  lang: 'ar' | 'en';
  /** from the server-side session only, never from the browser */
  deviceToken?: string | null;
}

/**
 * `body` is the whole envelope: most identity handlers answer flat (`registration_token`, `moodle_username`, … next
 * to `status`), others nest under `data` (APP odoo-contract.ts OdooEnvelope: `data?` plus `[key]: unknown`).
 * `status` is not only success/error: login answers `multi_account_required` (APP credentials.ts).
 */
export type OdooResult<T> =
  | { ok: true; code: number; status: string; data: T; body: Record<string, unknown> }
  | { ok: false; code: number | null; errorKey: string | null; message: string | null; data: unknown; body: Record<string, unknown>; inDoubt: boolean };

export type OdooTransportKind = 'timeout' | 'network' | 'redirect' | 'http' | 'size' | 'json' | 'envelope' | 'rpc' | 'aborted';

export class OdooTransportError extends Error {
  constructor(
    readonly kind: OdooTransportKind,
    readonly callname: OdooCallName,
    readonly inDoubt: boolean,
    readonly httpStatus: number | null = null,
  ) {
    super(`Odoo ${callname}: ${kind}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.name = 'OdooTransportError';
  }
}

/** One log line per call: never the payload, keys, tokens or phone numbers. */
export interface OdooCallLog {
  callname: OdooCallName;
  ms: number;
  outcome: 'ok' | 'error' | 'transport';
  /** error_key of an error envelope, or the transport kind */
  detail: string | null;
}

export interface OdooClientOptions {
  url: string;
  publicKey: string;
  secretKey: string;
  fetch?: typeof globalThis.fetch;
  readTimeoutMs?: number;
  writeTimeoutMs?: number;
  maxBytes?: number;
  onCall?: (log: OdooCallLog) => void;
}

const EnvelopeSchema = z.looseObject({
  code: z.number().int().nullish(),
  status: z.string().min(1),
  message: z.string().nullish(),
  error_key: z.string().nullish(),
  /** registration_complete names its failure here (APP registration.ts unwrap) */
  error_code: z.string().nullish(),
  data: z.unknown().optional(),
});
const RpcSchema = z.object({ result: z.unknown().optional(), error: z.unknown().optional() });

const secrets = new WeakMap<OdooClient, string>();

export class OdooClient {
  private readonly url: string;
  private readonly publicKey: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly readTimeoutMs: number;
  private readonly writeTimeoutMs: number;
  private readonly maxBytes: number;
  private readonly onCall?: (log: OdooCallLog) => void;

  constructor(o: OdooClientOptions) {
    this.url = `${o.url.replace(/\/+$/, '')}/api/call`;
    this.publicKey = o.publicKey;
    secrets.set(this, o.secretKey);
    this.fetchImpl = o.fetch ?? globalThis.fetch;
    this.readTimeoutMs = o.readTimeoutMs ?? 15_000;
    this.writeTimeoutMs = o.writeTimeoutMs ?? 45_000;
    this.maxBytes = o.maxBytes ?? 5 * 1024 * 1024;
    this.onCall = o.onCall;
  }

  toJSON(): Record<string, unknown> {
    return { url: this.url };
  }

  [inspect.custom](): string {
    return `OdooClient(${this.url})`;
  }

  async call<T = unknown>(callname: OdooCallName, data: Record<string, unknown>, ctx: OdooCallContext): Promise<OdooResult<T>> {
    // a runtime check too: a callname may come through an untyped path
    if (!(ODOO_CALLS as readonly string[]).includes(callname)) throw new Error(`Odoo call not allowed: ${String(callname)}`);
    const write = isWriteCall(callname);
    const started = Date.now();
    const log = (outcome: OdooCallLog['outcome'], detail: string | null) => {
      try {
        this.onCall?.({ callname, ms: Date.now() - started, outcome, detail });
      } catch {
        /* a logging failure never fails the call */
      }
    };
    const fail = (kind: OdooTransportKind, httpStatus: number | null = null): OdooTransportError => {
      log('transport', kind);
      return new OdooTransportError(kind, callname, write, httpStatus);
    };

    // the app's injection rules: lang and schema_version always; platform and device_token unless the caller set them
    const payload: Record<string, unknown> = { ...data, lang: ctx.lang === 'ar' ? 'ar_EG' : 'en_US', schema_version: ODOO_SCHEMA_VERSION };
    if (payload['platform'] === undefined) payload['platform'] = '';
    if (payload['device_token'] === undefined && ctx.deviceToken) payload['device_token'] = ctx.deviceToken;

    // cancel_cart_payment: up to three Fawry calls of 20 s each (see ODOO_CALLS)
    const timeout = AbortSignal.timeout(callname === 'cancel_cart_payment' ? 75_000 : write ? this.writeTimeoutMs : this.readTimeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: 'POST',
        // the only place the secret exists outside the WeakMap; never logged
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: secrets.get(this) ?? '' },
        body: JSON.stringify({ jsonrpc: '2.0', params: { publickey: this.publicKey, callname, data: payload } }),
        redirect: 'error',
        signal: timeout,
      });
    } catch (e) {
      throw fail(timeout.aborted ? 'timeout' : /redirect/i.test(String((e as { cause?: unknown })?.cause ?? e)) ? 'redirect' : 'network');
    }

    let text: string;
    try {
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined);
        throw fail('http', res.status);
      }
      text = await readCapped(res, this.maxBytes);
    } catch (e) {
      if (e instanceof OdooTransportError) throw e;
      throw fail(e instanceof SizeError ? 'size' : timeout.aborted ? 'timeout' : 'network');
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw fail('json');
    }
    const rpc = RpcSchema.safeParse(json);
    if (!rpc.success) throw fail('envelope');
    // a JSON-RPC framework error (no business envelope): an outage class, like the app's CoreOdooTransportError
    if (rpc.data.error != null && rpc.data.result === undefined) throw fail('rpc');
    const env = EnvelopeSchema.safeParse(rpc.data.result);
    if (!env.success) throw fail('envelope');
    const e = env.data;
    if (e.status !== 'error') {
      log('ok', null);
      return { ok: true, code: e.code ?? 200, status: e.status, data: (e.data ?? null) as T, body: e };
    }
    const errorKey = e.error_key ?? e.error_code ?? null;
    log('error', errorKey);
    return { ok: false, code: e.code ?? null, errorKey, message: e.message ?? null, data: e.data ?? null, body: e, inDoubt: write };
  }
}
