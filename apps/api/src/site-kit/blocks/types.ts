// Copied from ECMS Pro apps/api/src/site-kit/blocks/types.ts (commit 22554e87), unchanged.
/** What every block renderer receives: its (validated) section, the page context and the band the page gave it. */
import type { SiteBlockType, SiteSection } from '@exam/shared';
import type { Band, RenderCtx } from '../context.js';
import type { SafeHtml } from '../html.js';

export interface BlockArgs<T extends SiteBlockType> {
  s: SiteSection<T>;
  ctx: RenderCtx;
  /** the band the page composer assigned (white / paper alternate; ink for the tour and the CTA band) */
  band: Band;
  /** the section's layout (`variant`, or the block's first) */
  variant: string;
}

export type BlockRenderer<T extends SiteBlockType> = (a: BlockArgs<T>) => SafeHtml;
