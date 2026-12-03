// Copied from ECMS Pro packages/shared/src/site/preview-protocol.ts (commit 22554e87), unchanged.
/**
 * postMessage protocol between the CMS editor (parent, /admin) and the sandboxed preview iframe (`/__preview/<token>`,
 * opaque origin: `sandbox allow-scripts allow-popups`). docs/SAAS-DESIGN.md §1.4 item 7:
 *  - the parent accepts a message only when `event.source === iframe.contentWindow` AND it parses with
 *    previewFromFrameSchema (the origin of a sandboxed frame is "null", so it cannot be the check);
 *  - the frame posts with targetOrigin '*' (it cannot know the parent's origin) and never sends content, only ids and
 *    scroll positions; the parent posts back only highlight / scroll commands.
 *  - an autosave reloads the frame with `#y=<px>` (PREVIEW_SCROLL_HASH) so the scroll position survives.
 */
import { z } from 'zod';
import { SECTION_ID_RE } from './blocks.js';
import { isSafeHref } from './richtext.js';

export const PREVIEW_MESSAGE_SOURCE = 'ecms-preview';
export const PREVIEW_PROTOCOL_VERSION = 1;
/** `#y=<px>` on the preview URL restores the scroll position after a reload. */
export const PREVIEW_SCROLL_HASH = 'y';

const head = { source: z.literal(PREVIEW_MESSAGE_SOURCE), v: z.literal(PREVIEW_PROTOCOL_VERSION) };
const sectionId = z.string().regex(SECTION_ID_RE);
const scrollY = z.number().int().min(0).max(1_000_000);

/** Frame → editor. */
export const previewFromFrameSchema = z.discriminatedUnion('type', [
  /** the page rendered (its section ids in order, for the outline) */
  z.object({ ...head, type: z.literal('ready'), sections: z.array(sectionId).max(100), height: z.number().int().min(0).max(1_000_000) }),
  /** click-to-select a section */
  z.object({ ...head, type: z.literal('select'), sectionId }),
  /** the frame scrolled (debounced); the editor keeps it for the next reload's #y= */
  z.object({ ...head, type: z.literal('scroll'), y: scrollY }),
  /**
   * a link was clicked inside the preview (navigation is blocked; the editor may offer to open the page): only a target
   * the sites may render (isSafeHref) — a javascript: / protocol-relative href makes the whole message invalid
   */
  z.object({ ...head, type: z.literal('link'), href: z.string().max(500).refine((h) => isSafeHref(h)) }),
]);
export type PreviewFromFrame = z.infer<typeof previewFromFrameSchema>;

/** Editor → frame. */
export const previewToFrameSchema = z.discriminatedUnion('type', [
  z.object({ ...head, type: z.literal('highlight'), sectionId: sectionId.nullable() }),
  z.object({ ...head, type: z.literal('scroll-to'), sectionId }),
]);
export type PreviewToFrame = z.infer<typeof previewToFrameSchema>;

/** A valid frame → editor message, or null (anything else is ignored). */
export function parsePreviewFromFrame(data: unknown): PreviewFromFrame | null {
  const r = previewFromFrameSchema.safeParse(data);
  return r.success ? r.data : null;
}

/** A valid editor → frame message, or null. */
export function parsePreviewToFrame(data: unknown): PreviewToFrame | null {
  const r = previewToFrameSchema.safeParse(data);
  return r.success ? r.data : null;
}
