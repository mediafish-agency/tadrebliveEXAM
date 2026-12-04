/**
 * Client of the Moodle web services, used the way the app uses them (service `moodle_mobile_app`):
 *   token    POST {MOODLE_URL}/login/token.php  username, password, service   → {token} | {error, errorcode}
 *   call     POST {MOODLE_URL}/webservice/rest/server.php?moodlewsrestformat=json&wsfunction=…  wstoken + params
 *            with the app's settings (filter, fileurl, lang) → JSON, or HTTP 200 {exception, errorcode, message};
 *            a PHP Error inside the function comes back without errorcode (MDL webservice/rest/locallib.php generate_error)
 *   file     GET  {MOODLE_URL}/webservice/pluginfile.php/<path>?token=…   (the token never reaches the browser, 05 §3)
 *   upload   POST {MOODLE_URL}/webservice/upload.php  multipart token, filearea=draft, itemid=0, file_1
 *            → [{itemid, filename…}] | [{errortype, error}] | {error, errorcode} (MDL public/webservice/upload.php)
 *
 * The token is shared with the app (Moodle reuses one token per user and service, MDL lib/external/classes/util.php
 * 403-405): this client never revokes it. `invalidtoken` → MoodleError.invalidToken, and the caller ends the web session.
 */
import { z } from 'zod';
import { readCapped, SizeError } from '../core/http/read-capped.js';

/**
 * Every wsfunction the BFF may call, all of them calls the app makes with its service moodle_mobile_app. Add one here
 * only together with the route that needs it (as ODOO_CALLS).
 */
export const MOODLE_CALLS = [
  // identity (02 I1, I13)
  'core_webservice_get_site_info', 'core_user_get_users_by_field', 'local_mediafish_odoo_update_own_profile', 'core_user_update_picture',
  // the catalog by category (APP courses/pages/categories, components/course-list-item)
  'core_course_get_categories', 'core_course_get_courses_by_field', 'core_enrol_get_users_courses',
  // the card's enrolment icons (APP enrol-helper getEnrolmentIcons, enrol/self and enrol/guest getInfoIcons)
  'enrol_self_get_instance_info', 'enrol_guest_get_instance_info',
  // the course page (APP course/pages/course-summary getCourseData)
  'core_enrol_get_course_enrolment_methods',
  // the enrolled course (APP course/pages/index, pages/contents, components/purchase-options guessIsTeacher, course-format logView)
  'core_course_get_contents', 'core_course_get_user_administration_options', 'core_course_view_course',
] as const;
export type MoodleCall = (typeof MOODLE_CALLS)[number];

/** A Moodle file URL as a files-proxy path (the proxy adds the token); anything that is not a pluginfile URL: null. */
export function filesPath(url: string | undefined): string | null {
  const at = url?.indexOf('/pluginfile.php/') ?? -1;
  return url && at >= 0 ? `/api/files/${url.slice(at + '/pluginfile.php/'.length)}` : null;
}

/** Moodle's formatted HTML with its file URLs on the files proxy. */
export const filesHtml = (html: string): string => html.replace(/\bhttps?:\/\/[^"'\s<>]*?\/pluginfile\.php\//gi, '/api/files/');

export class MoodleError extends Error {
  constructor(
    readonly errorcode: string,
    readonly wsfunction: string,
  ) {
    super(`Moodle ${wsfunction}: ${errorcode}`);
    this.name = 'MoodleError';
  }

  get invalidToken(): boolean {
    return this.errorcode === 'invalidtoken';
  }
}

export class MoodleTransportError extends Error {
  constructor(
    readonly kind: 'timeout' | 'network' | 'http' | 'json' | 'size',
    readonly wsfunction: string,
    readonly httpStatus: number | null = null,
  ) {
    super(`Moodle ${wsfunction}: ${kind}${httpStatus ? ` (HTTP ${httpStatus})` : ''}`);
    this.name = 'MoodleTransportError';
  }
}

export interface MoodleClientOptions {
  url: string;
  service: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

type Param = string | number | boolean | null | undefined | Param[] | { [k: string]: Param };

/** Moodle's REST params are PHP form arrays: {ids:[1,2], opt:[{name:'a'}]} → ids[0]=1&ids[1]=2&opt[0][name]=a */
export function flattenParams(params: Record<string, Param>, into = new URLSearchParams(), prefix = ''): URLSearchParams {
  for (const [k, v] of Object.entries(params)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === null || v === undefined) continue;
    if (Array.isArray(v)) flattenParams(Object.fromEntries(v.map((x, i) => [String(i), x])), into, key);
    else if (typeof v === 'object') flattenParams(v, into, key);
    else into.append(key, typeof v === 'boolean' ? (v ? '1' : '0') : String(v));
  }
  return into;
}

const TokenSchema = z.union([
  z.object({ token: z.string().min(1) }),
  z.object({ error: z.string().optional(), errorcode: z.string() }),
]);
const ExceptionSchema = z.object({ exception: z.string(), errorcode: z.string().optional() });
/** upload.php is an AJAX_SCRIPT: a thrown exception comes back as {error, errorcode}; a refused file as {errortype} */
const UploadSchema = z.union([
  z.tuple([z.object({ itemid: z.number().int().positive() })]).rest(z.unknown()),
  z.tuple([z.object({ errortype: z.string() })]).rest(z.unknown()),
  z.object({ errorcode: z.string() }),
]);

/** Query keys a proxied file may keep; everything else (and any `token`) is dropped. */
const FILE_QUERY_KEYS = new Set(['forcedownload', 'preview']);
const PLUGINFILE = '/webservice/pluginfile.php/';

export class MoodleClient {
  private readonly base: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  constructor(private readonly o: MoodleClientOptions) {
    this.base = o.url.replace(/\/+$/, '');
    this.fetchImpl = o.fetch ?? globalThis.fetch;
    this.timeoutMs = o.timeoutMs ?? 30_000;
    this.maxBytes = o.maxBytes ?? 10 * 1024 * 1024;
  }

  /** The password is used for this one request and never kept (03, D2). */
  async token(username: string, password: string): Promise<{ ok: true; token: string } | { ok: false; errorcode: string }> {
    const body = new URLSearchParams({ username, password, service: this.o.service });
    const json = await this.post('token.php', `${this.base}/login/token.php`, body);
    const r = TokenSchema.safeParse(json);
    if (!r.success) throw new MoodleTransportError('json', 'token.php');
    return 'token' in r.data ? { ok: true, token: r.data.token } : { ok: false, errorcode: r.data.errorcode };
  }

  /** `lang`: the language Moodle formats the answer in (the session's), as the app sends its own. */
  async call<T = unknown>(token: string, wsfunction: MoodleCall, params: Record<string, Param> = {}, lang?: 'ar' | 'en'): Promise<T> {
    // a runtime check too: a name may come through an untyped path
    if (!(MOODLE_CALLS as readonly string[]).includes(wsfunction)) throw new Error(`Moodle call not allowed: ${String(wsfunction)}`);
    const url = `${this.base}/webservice/rest/server.php?moodlewsrestformat=json&wsfunction=${wsfunction}`;
    const body = flattenParams(params);
    // every app call: Moodle's filters on (multilang…), file URLs rewritten, the app's language (APP authenticated-site.ts:449-450, 819)
    body.set('moodlewssettingfilter', 'true');
    body.set('moodlewssettingfileurl', 'true');
    if (lang) body.set('moodlewssettinglang', lang);
    body.set('wstoken', token);
    const json = await this.post(wsfunction, url, body);
    const ex = ExceptionSchema.safeParse(json);
    if (ex.success) throw new MoodleError(ex.data.errorcode ?? ex.data.exception, wsfunction);
    return json as T;
  }

  /** One file into the user's draft area, as the app's file uploader does: its draft item id. */
  async upload(token: string, filename: string, bytes: Uint8Array, type: string): Promise<number> {
    const body = new FormData();
    body.set('token', token);
    body.set('filearea', 'draft');
    body.set('itemid', '0');
    body.set('file_1', new Blob([bytes], { type }), filename);
    const r = UploadSchema.safeParse(await this.post('upload.php', `${this.base}/webservice/upload.php`, body));
    if (!r.success) throw new MoodleTransportError('json', 'upload.php');
    if (!Array.isArray(r.data)) throw new MoodleError(r.data.errorcode, 'upload.php');
    const [first] = r.data;
    if ('errortype' in first) throw new MoodleError(first.errortype, 'upload.php');
    return first.itemid;
  }

  /**
   * The Moodle URL of a proxied file, or null when the path is not a pluginfile path. `path` is what follows
   * `/api/files/` (the SPA rewrites `…/pluginfile.php/<path>` to `/api/files/<path>`). The host is always MOODLE_URL,
   * so there is no SSRF; the normalised path must stay under /webservice/pluginfile.php/ (no `..` escape).
   */
  fileUrl(path: string, query: URLSearchParams, token: string): URL | null {
    let url: URL;
    try {
      url = new URL(`${this.base}${PLUGINFILE}${path.replace(/^\/+/, '')}`);
    } catch {
      return null;
    }
    if (url.origin !== new URL(this.base).origin || !url.pathname.startsWith(PLUGINFILE) || url.pathname === PLUGINFILE) return null;
    for (const [k, v] of query) if (FILE_QUERY_KEYS.has(k)) url.searchParams.append(k, v);
    url.searchParams.set('token', token);
    return url;
  }

  /** Fetch a file for streaming back to the browser (the caller checks status and sets safe headers). */
  file(url: URL): Promise<Response> {
    return this.fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  }

  private async post(fn: string, url: string, body: URLSearchParams | FormData): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        // fetch writes the multipart boundary itself
        headers: body instanceof FormData ? { accept: 'application/json' } : { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body,
        redirect: 'error',
        signal: timeout,
      });
    } catch {
      throw new MoodleTransportError(timeout.aborted ? 'timeout' : 'network', fn);
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new MoodleTransportError('http', fn, res.status);
    }
    let text: string;
    try {
      text = await readCapped(res, this.maxBytes);
    } catch (e) {
      throw new MoodleTransportError(e instanceof SizeError ? 'size' : timeout.aborted ? 'timeout' : 'network', fn);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new MoodleTransportError('json', fn);
    }
  }
}
