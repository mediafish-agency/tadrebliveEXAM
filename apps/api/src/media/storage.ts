// Copied from ECMS Pro apps/api/src/core/media/storage.ts (commit 22554e87), changed: imports only.
/**
 * Content-addressed storage of the media library (docs/SAAS-DESIGN.md §5.3): every file of a media item lives at
 * `FILES_DIR/p/<aa>/<sha256>-<w>.<ext>` (`<aa>` = the first two hex digits of the item's sha256, `<w>` = the variant's
 * width; the Open Graph crop is `-og.jpg`), served by Caddy at `/files/p/…` (immutable, nosniff, sandboxed). Every
 * file of an item is named after the item's address (its stripped original's sha256), not its own bytes: the media
 * service writes an item's files only while the item is new or being revived (never under a live item), so a path never
 * changes meaning. Writes go to a temp file renamed into place (a reader never sees half a file). Production sets
 * FILES_DIR=/var/lib/exam/files (outside the release directory).
 */
import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { FILES_PATH_PREFIX, type CmsMediaMime } from '@exam/shared';
import { env } from '../config/env.js';

export const MEDIA_EXT: Record<CmsMediaMime, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const SHA_RE = /^[0-9a-f]{64}$/;
const SUFFIX_RE = /^(?:[1-9][0-9]{0,4}|og)$/;
/** A stored file's path below FILES_DIR (what `/files/` serves): `p/<aa>/<sha>-<suffix>.<ext>`. */
const REL_RE = /^p\/[0-9a-f]{2}\/[0-9a-f]{64}-(?:[1-9][0-9]{0,4}|og)\.(?:png|jpg|webp)$/;

let rootOverride: string | null = null;

/** The absolute storage root (FILES_DIR). */
export function filesRoot(): string {
  return resolve(rootOverride ?? env().FILES_DIR);
}

/** Tests only: store under `dir` (null = FILES_DIR again). */
export function setFilesRootForTests(dir: string | null): void {
  rootOverride = dir;
}

/** The relative path of one file of a media item (`suffix` = the width, or 'og'). */
export function mediaRelPath(sha256: string, suffix: number | 'og', mime: CmsMediaMime): string {
  const s = String(suffix);
  if (!SHA_RE.test(sha256) || !SUFFIX_RE.test(s)) throw new Error('media path: bad sha256 or suffix');
  return `p/${sha256.slice(0, 2)}/${sha256}-${s}.${MEDIA_EXT[mime]}`;
}

/** The public URL path of a stored file (`/files/p/…`). */
export const mediaPublicPath = (rel: string): string => `${FILES_PATH_PREFIX}${rel}`;

/** The relative path of a public `/files/p/…` path, or null when it is not one of ours. */
export function relFromPublicPath(path: string): string | null {
  if (!path.startsWith(FILES_PATH_PREFIX)) return null;
  const rel = path.slice(FILES_PATH_PREFIX.length);
  return REL_RE.test(rel) ? rel : null;
}

function absolute(rel: string): string {
  if (!REL_RE.test(rel)) throw new Error('media path: not a media file path');
  const root = filesRoot();
  const abs = resolve(join(root, rel));
  if (!abs.startsWith(root + sep)) throw new Error('media path: outside the storage root');
  return abs;
}

/** Write one file (idempotent: the name is its content's address). */
export async function writeMediaFile(rel: string, bytes: Buffer): Promise<void> {
  const abs = absolute(rel);
  await mkdir(dirname(abs), { recursive: true, mode: 0o755 });
  const tmp = `${abs}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, bytes, { mode: 0o644, flag: 'wx' });
    await rename(tmp, abs);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/** Remove the files of a deleted item (best-effort: a missing file is fine). */
export async function removeMediaFiles(rels: readonly string[]): Promise<void> {
  for (const rel of rels) {
    try {
      await rm(absolute(rel), { force: true });
    } catch (e) {
      console.warn(JSON.stringify({ level: 'warn', msg: 'media file not removed', rel, err: e instanceof Error ? e.message : String(e) }));
    }
  }
}
