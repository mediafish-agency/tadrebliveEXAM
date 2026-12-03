// Copied from ECMS Pro apps/api/src/core/media/media.service.ts (commit 22554e87), changed: no posts in the usage count; this BFF's request context and schema.
/**
 * The media library (`cms_media`, docs/SAAS-DESIGN.md §5.3): the browser prepares the variants (generalizing
 * features/settings/center/logo-prepare.ts: the original at most 2560 px, WebP at 640 / 1280 / 1920 px when narrower
 * than the original, the 1200×630 JPEG Open Graph crop) and the server trusts none of it — each file is sniffed by its
 * bytes, sized, capped at 2 MB, stripped of its metadata and stored content-addressed (storage.ts). An item is keyed by
 * the sha256 of its stripped original: the same picture uploaded twice is one item. Deletion is refused while anything
 * uses the item (page drafts and live versions, globals, SEO images, Markdown `/files/` images); a
 * deleted item's files are removed. Changing an item's alt text bumps the site epoch when the item is in use (the live
 * pages show it). YouTube posters (youtube.ts) are items of source `youtube_poster`.
 */
import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  CMS_MEDIA_UPLOAD_FIELDS, MEDIA_LIMITS, OG_IMAGE, lText, type CmsMediaDto, type CmsMediaMime, type CmsMediaSource, type CmsMediaUploadMeta, type CmsMediaVariant, type L,
} from '@exam/shared';
import { cmsError } from '../cms/errors.js';
import { bumpSiteEpoch } from '../cms/site-purge.js';
import { cmsMedia } from '../db/schema.js';
import { maybeUser, pconn, pgError, platformAuditLog, type PlatformConn, runInPlatformTx } from '../core/request-context.js';
import { checkMediaImage, type SniffedImage } from './image.js';
import { mediaPublicPath, mediaRelPath, relFromPublicPath, removeMediaFiles, writeMediaFile } from './storage.js';
import { posterFetch, youtubePosterUrl } from './youtube.js';

/** Multipart field names of POST /api/admin/cms/media (@exam/shared CMS_MEDIA_UPLOAD_FIELDS). */
export const MEDIA_UPLOAD_FIELDS = CMS_MEDIA_UPLOAD_FIELDS;
export const MEDIA_FILE_FIELDS = [MEDIA_UPLOAD_FIELDS.original, ...MEDIA_LIMITS.variantWidths.map(MEDIA_UPLOAD_FIELDS.variant), MEDIA_UPLOAD_FIELDS.og];

export interface UploadedPart {
  buffer: Buffer;
  size: number;
}
export type UploadedParts = Partial<Record<string, UploadedPart[]>>;

const emptyL = (): L => ({ ar: '', en: '' });
const focalSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });
export const mediaMetaSchema = z.object({
  alt: lText(200).default(emptyL),
  focal: focalSchema.nullable().optional(),
});
/** PATCH API.platform.cms.mediaItem */
export const mediaPatchSchema = z.object({ alt: lText(200).optional(), focal: focalSchema.nullable().optional() });

type MediaRow = typeof cmsMedia.$inferSelect;

interface PreparedFile {
  rel: string;
  bytes: Buffer;
}

interface PreparedMedia {
  sha256: string;
  image: SniffedImage;
  bytes: number;
  variants: CmsMediaVariant[];
  og: CmsMediaVariant | null;
  files: PreparedFile[];
}

const sha256Of = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** A failed poster capture is not retried for this long. */
const POSTER_RETRY_MS = 10 * 60_000;
/** The poster caches stay small: past this many ids the oldest half is dropped. */
const POSTER_CACHE_MAX = 500;

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > POSTER_CACHE_MAX) for (const k of [...map.keys()].slice(0, POSTER_CACHE_MAX / 2)) map.delete(k);
}
const invalid = (field: string, reason: string) => cmsError('cms_media_invalid', { field, reason });

function variantOf(sha: string, suffix: number | 'og', mime: CmsMediaMime, image: SniffedImage, bytes: Buffer): { file: PreparedFile; variant: CmsMediaVariant } {
  const rel = mediaRelPath(sha, suffix, mime);
  return { file: { rel, bytes }, variant: { w: image.width, h: image.height, sha256: sha256Of(bytes), bytes: bytes.length, path: mediaPublicPath(rel), mime } };
}

/** Check every uploaded file and lay out what will be stored (nothing is written yet). */
export function prepareUpload(parts: UploadedParts): PreparedMedia {
  const one = (field: string): Buffer | null => {
    const list = parts[field];
    if (!list?.length) return null;
    if (list.length > 1) throw invalid(field, 'duplicate');
    const b = list[0]!.buffer;
    if (b.length > MEDIA_LIMITS.maxVariantBytes) throw cmsError('cms_media_too_large', { field, maxBytes: MEDIA_LIMITS.maxVariantBytes });
    return b;
  };
  const raw = one(MEDIA_UPLOAD_FIELDS.original);
  if (!raw) throw invalid(MEDIA_UPLOAD_FIELDS.original, 'required');
  const original = checkMediaImage(raw);
  if (!original.ok) throw invalid(MEDIA_UPLOAD_FIELDS.original, original.reason);
  const { image } = original;
  if (Math.max(image.width, image.height) > MEDIA_LIMITS.maxEdgePx) throw invalid(MEDIA_UPLOAD_FIELDS.original, 'dimensions');
  const sha = sha256Of(original.bytes);
  const main = variantOf(sha, image.width, image.mime, image, original.bytes);
  const files = [main.file];
  const variants = [main.variant];

  for (const w of MEDIA_LIMITS.variantWidths) {
    const field = MEDIA_UPLOAD_FIELDS.variant(w);
    const b = one(field);
    if (!b) continue;
    const v = checkMediaImage(b);
    if (!v.ok) throw invalid(field, v.reason);
    const expectedH = Math.round((w * image.height) / image.width);
    if (v.image.mime !== 'image/webp' || v.image.width !== w || w >= image.width || Math.abs(v.image.height - expectedH) > 2) throw invalid(field, 'dimensions');
    const made = variantOf(sha, w, 'image/webp', v.image, v.bytes);
    files.push(made.file);
    variants.push(made.variant);
  }

  let og: CmsMediaVariant | null = null;
  const ogRaw = one(MEDIA_UPLOAD_FIELDS.og);
  if (ogRaw) {
    const v = checkMediaImage(ogRaw);
    if (!v.ok) throw invalid(MEDIA_UPLOAD_FIELDS.og, v.reason);
    if (v.image.mime !== OG_IMAGE.mime || v.image.width !== OG_IMAGE.width || v.image.height !== OG_IMAGE.height) throw invalid(MEDIA_UPLOAD_FIELDS.og, 'dimensions');
    const made = variantOf(sha, 'og', 'image/jpeg', v.image, v.bytes);
    files.push(made.file);
    og = made.variant;
  }
  variants.sort((a, b) => a.w - b.w);
  return { sha256: sha, image, bytes: original.bytes.length, variants, og, files };
}

/** Parse the multipart `meta` field (CmsMediaUploadMeta as JSON). */
export function parseUploadMeta(raw: unknown): CmsMediaUploadMeta {
  let value: unknown = {};
  if (typeof raw === 'string' && raw.trim()) {
    try {
      value = JSON.parse(raw);
    } catch {
      throw invalid(MEDIA_UPLOAD_FIELDS.meta, 'json');
    }
  }
  const r = mediaMetaSchema.safeParse(value);
  if (!r.success) throw invalid(MEDIA_UPLOAD_FIELDS.meta, r.error.issues[0]?.path.join('.') || 'invalid');
  return { alt: r.data.alt, focal: r.data.focal ?? null };
}

export function toMediaDto(row: MediaRow, usage?: number): CmsMediaDto {
  return {
    id: row.id, sha256: row.sha256, mime: row.mime, width: row.width, height: row.height, bytes: row.bytes, variants: row.variants,
    ogVariant: row.ogVariant ?? null, alt: row.alt, focal: row.focal ?? null, source: row.source, createdAt: row.createdAt.toISOString(),
    ...(usage === undefined ? {} : { usage }),
  };
}

/** The stored file paths of an item (below FILES_DIR). */
const relsOf = (row: Pick<MediaRow, 'variants' | 'ogVariant'>): string[] =>
  [...row.variants, ...(row.ogVariant ? [row.ogVariant] : [])].map((v) => relFromPublicPath(v.path)).filter((r): r is string => !!r);

/**
 * How many content items use each media item: a page (draft or live version), a global (draft or published).
 * References are `mediaId` / `ogImageMediaId` anywhere in the JSON and `/files/p/<aa>/<sha256>-…` paths in any text.
 */
export async function mediaUsage(conn: PlatformConn, ids?: readonly number[]): Promise<Map<number, number>> {
  const filter = ids ? sql`where u.id = any(${`{${ids.join(',')}}`}::int[])` : sql``;
  const r = await conn.execute(sql`
    with docs as (
      select 'page:' || p.id as src, p.draft as doc from cms_pages p where p.status <> 'archived'
      union all select 'page:' || p.id, v.doc from cms_pages p join cms_page_versions v on v.id = p.published_version_id where p.status <> 'archived'
      union all select 'global:' || g.key, g.draft from cms_globals g
      union all select 'global:' || g.key, g.published from cms_globals g where g.published is not null
    ), refs as (
      select d.src, x #>> '{}' as mid from docs d cross join lateral jsonb_path_query(d.doc, 'lax $.**.mediaId') x
      union all select d.src, x #>> '{}' from docs d cross join lateral jsonb_path_query(d.doc, 'lax $.**.ogImageMediaId') x
      union all select d.src, m.id::text from docs d
        cross join lateral regexp_matches(d.doc::text, '/files/p/[0-9a-f]{2}/([0-9a-f]{64})-', 'g') as f(hit)
        join cms_media m on m.sha256 = f.hit[1]
    ), used as (
      select mid::int as id, count(distinct src)::int as n from refs where mid ~ '^[0-9]{1,9}$' group by 1
    )
    select u.id, u.n from used u ${filter}`);
  return new Map((r.rows as { id: number; n: number }[]).map((x) => [Number(x.id), Number(x.n)]));
}

@Injectable()
export class MediaService {
  private readonly log = new Logger('Media');
  /** youtube id → media id (the poster is captured once per process; the sha256 dedupes across restarts) */
  private readonly posters = new Map<string, number>();
  /** youtube id → when to try again after a failed capture (autosaves never wait on YouTube twice in a row) */
  private readonly posterFailures = new Map<string, number>();

  /** POST API.platform.cms.media */
  async upload(parts: UploadedParts, metaRaw: unknown): Promise<CmsMediaDto> {
    const prepared = prepareUpload(parts);
    const meta = parseUploadMeta(metaRaw);
    const { dto, existing } = await this.store(prepared, meta, 'upload');
    void platformAuditLog('cms.media.upload', null, {
      mediaId: dto.id, mime: dto.mime, width: dto.width, height: dto.height, files: existing ? 0 : prepared.files.length, ...(existing ? { existing: true } : {}),
    });
    return dto;
  }

  /**
   * Write the files, then the row; a deleted item with the same content is revived. An item already in the library is
   * returned as it is and NOTHING is written: its variant files are named after the original's address, not their own,
   * so writing a new upload's variants would swap what live pages show (and what browsers keep for a year) without a
   * publish.
   */
  private async store(p: PreparedMedia, meta: CmsMediaUploadMeta, source: CmsMediaSource): Promise<{ dto: CmsMediaDto; existing: boolean }> {
    const [live] = await pconn().select().from(cmsMedia).where(and(eq(cmsMedia.sha256, p.sha256), isNull(cmsMedia.deletedAt)));
    if (live) return { dto: toMediaDto(live), existing: true };
    for (const f of p.files) await writeMediaFile(f.rel, f.bytes);
    const uid = maybeUser()?.id ?? null;
    const save = () => runInPlatformTx(async (tx) => {
      const [existing] = await tx.select().from(cmsMedia).where(eq(cmsMedia.sha256, p.sha256)).for('update');
      if (existing && !existing.deletedAt) return { row: existing, revived: false };
      const values = {
        mime: p.image.mime, width: p.image.width, height: p.image.height, bytes: p.bytes, variants: p.variants, ogVariant: p.og,
        alt: meta.alt, focal: meta.focal ?? null, source, createdBy: uid,
      };
      if (existing) {
        const [row] = await tx.update(cmsMedia).set({ ...values, deletedAt: null, createdAt: sql`now()` }).where(eq(cmsMedia.id, existing.id)).returning();
        return { row: row!, revived: true };
      }
      const [row] = await tx.insert(cmsMedia).values({ sha256: p.sha256, ...values }).returning();
      return { row: row!, revived: false };
    });
    let out: { row: MediaRow; revived: boolean };
    try {
      out = await save();
    } catch (e) {
      if (pgError(e)?.code !== '23505') throw e;
      out = await save(); // the same picture uploaded at the same moment: the other upload's row
    }
    // a delete of this content that committed just before may have removed the files after we wrote them
    if (out.revived) for (const f of p.files) await writeMediaFile(f.rel, f.bytes);
    return { dto: toMediaDto(out.row, out.revived ? 0 : undefined), existing: false };
  }

  /** GET API.platform.cms.media?q=&before= : newest first, 60 at a time, with usage counts. */
  async list(q?: string, before?: number): Promise<CmsMediaDto[]> {
    const conn = pconn();
    const term = q?.trim().slice(0, 80);
    const like = term ? `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await conn.select().from(cmsMedia)
      .where(and(
        isNull(cmsMedia.deletedAt),
        before ? lt(cmsMedia.id, before) : undefined,
        like ? or(sql`${cmsMedia.alt} ->> 'ar' ilike ${like}`, sql`${cmsMedia.alt} ->> 'en' ilike ${like}`) : undefined,
      ))
      .orderBy(desc(cmsMedia.id)).limit(60);
    const usage = rows.length ? await mediaUsage(conn, rows.map((r) => r.id)) : new Map<number, number>();
    return rows.map((r) => toMediaDto(r, usage.get(r.id) ?? 0));
  }

  /** PATCH API.platform.cms.mediaItem: alt text / focal point (live pages show them: epoch bump when in use). */
  async update(id: number, patch: z.infer<typeof mediaPatchSchema>): Promise<CmsMediaDto> {
    const dto = await runInPlatformTx(async (tx) => {
      const [row] = await tx.update(cmsMedia)
        .set({ ...(patch.alt ? { alt: patch.alt } : {}), ...(patch.focal !== undefined ? { focal: patch.focal } : {}) })
        .where(and(eq(cmsMedia.id, id), isNull(cmsMedia.deletedAt))).returning();
      if (!row) throw cmsError('cms_not_found');
      const usage = (await mediaUsage(tx, [id])).get(id) ?? 0;
      if (usage > 0) await bumpSiteEpoch(tx);
      return toMediaDto(row, usage);
    });
    void platformAuditLog('cms.media.update', null, { mediaId: id, fields: Object.keys(patch) });
    return dto;
  }

  /** DELETE API.platform.cms.mediaItem: only an unused item (409 cms_media_in_use); its files go after the commit. */
  async remove(id: number): Promise<void> {
    const row = await runInPlatformTx(async (tx) => {
      const [r] = await tx.select().from(cmsMedia).where(and(eq(cmsMedia.id, id), isNull(cmsMedia.deletedAt))).for('update');
      if (!r) throw cmsError('cms_not_found');
      const usage = (await mediaUsage(tx, [id])).get(id) ?? 0;
      if (usage > 0) throw cmsError('cms_media_in_use', { usage });
      await tx.update(cmsMedia).set({ deletedAt: sql`now()` }).where(eq(cmsMedia.id, id));
      return r;
    });
    // the files go once the delete committed, under the row's lock: an upload of the same picture that revives the item
    // waits for the lock (its transaction locks the row too) and writes its files again after its own commit; one that
    // revived it before we got the lock leaves the item live, and its files stay
    await runInPlatformTx(async (tx) => {
      const [now] = await tx.select({ deletedAt: cmsMedia.deletedAt }).from(cmsMedia).where(eq(cmsMedia.id, id)).for('update');
      if (now?.deletedAt) await removeMediaFiles(relsOf(row));
    });
    void platformAuditLog('cms.media.delete', null, { mediaId: id });
  }

  /**
   * The poster of a YouTube video as a media item (POST …/media/youtube-poster, and a video section saved without a
   * poster): fetched once, stripped, stored like an upload (source `youtube_poster`, alt text empty until the editor
   * writes it). 502 cms_poster_unavailable when YouTube does not answer with a JPEG thumbnail (then the id is not tried
   * again for 10 minutes).
   */
  async capturePoster(youtubeId: string): Promise<CmsMediaDto> {
    const url = youtubePosterUrl(youtubeId);
    if (!url) throw invalid('youtubeId', 'invalid');
    const known = this.posters.get(youtubeId);
    if (known) {
      const [row] = await pconn().select().from(cmsMedia).where(and(eq(cmsMedia.id, known), isNull(cmsMedia.deletedAt)));
      if (row) return toMediaDto(row);
      this.posters.delete(youtubeId);
    }
    if ((this.posterFailures.get(youtubeId) ?? 0) > Date.now()) throw cmsError('cms_poster_unavailable');
    const failed = (why: string) => {
      this.log.warn(`youtube poster not fetched (${youtubeId}): ${why}`);
      remember(this.posterFailures, youtubeId, Date.now() + POSTER_RETRY_MS);
      return cmsError('cms_poster_unavailable');
    };
    let bytes: Buffer;
    try {
      bytes = await posterFetch()(url);
    } catch (e) {
      throw failed(e instanceof Error ? e.message : String(e));
    }
    const v = checkMediaImage(bytes);
    if (!v.ok || v.image.mime !== 'image/jpeg' || v.image.width > 1280 || v.image.height > 720) throw failed('not a JPEG thumbnail');
    this.posterFailures.delete(youtubeId);
    const sha = sha256Of(v.bytes);
    const main = variantOf(sha, v.image.width, 'image/jpeg', v.image, v.bytes);
    const { dto } = await this.store(
      { sha256: sha, image: v.image, bytes: v.bytes.length, variants: [main.variant], og: null, files: [main.file] },
      { alt: emptyL(), focal: null }, 'youtube_poster',
    );
    remember(this.posters, youtubeId, dto.id);
    void platformAuditLog('cms.media.youtube_poster', null, { mediaId: dto.id, youtubeId });
    return dto;
  }

  /** capturePoster for a draft save: the media id, or null when it cannot be had (the save goes on without it). */
  async posterFor(youtubeId: string): Promise<number | null> {
    try {
      return (await this.capturePoster(youtubeId)).id;
    } catch {
      return null;
    }
  }
}
