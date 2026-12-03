// Copied from ECMS Pro apps/web/src/app/shared/site-editor/preview.spec.ts (commit 22554e87), unchanged.
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { Subject, throwError } from 'rxjs';
import { PREVIEW_MESSAGE_SOURCE, PREVIEW_PROTOCOL_VERSION, type CmsPreviewTokenResponse } from '@exam/shared';
import {
  PreviewPointer, PreviewTokenKeeper, TOKEN_REFRESH_LEAD_MS, TOKEN_REFRESH_MIN_MS, TOKEN_RETRY_MS, acceptPreviewMessage, fittingDevice, isPreviewUrl, postToFrame, previewSrc, shareUrl,
} from './preview';
import { FakeTimers, flush } from './testing';

const head = { source: PREVIEW_MESSAGE_SOURCE, v: PREVIEW_PROTOCOL_VERSION };

describe('preview URL', () => {
  it('adds lang, the reload counter and #y=', () => {
    expect(previewSrc('/__preview/tok', { lang: 'en', reload: 3, y: 120.6 })).toBe('/__preview/tok?lang=en&r=3#y=121');
    expect(previewSrc('/__preview/tok?a=1', { lang: 'ar', reload: 0, y: -5 })).toBe('/__preview/tok?a=1&lang=ar&r=0#y=0');
  });

  it('the share link is absolute, English adds ?lang=en', () => {
    expect(shareUrl('https://ecms.tadreb.live/', '/__preview/t', 'ar')).toBe('https://ecms.tadreb.live/__preview/t');
    expect(shareUrl('https://ecms.tadreb.live', '/__preview/t', 'en')).toBe('https://ecms.tadreb.live/__preview/t?lang=en');
    expect(shareUrl('https://x', 'https://ecms.tadreb.live/__preview/t', 'ar')).toBe('https://ecms.tadreb.live/__preview/t');
  });
});

describe('preview messages', () => {
  const frame = { name: 'frame' };
  const other = { name: 'other' };

  it('accepts only this frame\'s messages that match the schema', () => {
    const select = { ...head, type: 'select', sectionId: 'abc123' };
    expect(acceptPreviewMessage({ source: frame, data: select }, frame)).toEqual(select);
    expect(acceptPreviewMessage({ source: other, data: select }, frame)).toBeNull();
    expect(acceptPreviewMessage({ source: null, data: select }, null)).toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: { ...select, sectionId: '<img>' } }, frame)).toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: { ...select, v: 2 } }, frame)).toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: { ...head, type: 'eval', code: '1' } }, frame)).toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: 'string' }, frame)).toBeNull();
  });

  it('a link message carries only a safe target', () => {
    expect(acceptPreviewMessage({ source: frame, data: { ...head, type: 'link', href: '/pricing' } }, frame)).not.toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: { ...head, type: 'link', href: 'javascript:alert(1)' } }, frame)).toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: { ...head, type: 'link', href: '//evil.example' } }, frame)).toBeNull();
  });

  it('ready / scroll are validated too', () => {
    expect(acceptPreviewMessage({ source: frame, data: { ...head, type: 'ready', sections: ['abc123'], height: 900 } }, frame)).not.toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: { ...head, type: 'scroll', y: 40 } }, frame)).not.toBeNull();
    expect(acceptPreviewMessage({ source: frame, data: { ...head, type: 'scroll', y: -1 } }, frame)).toBeNull();
  });

  it('posts only valid commands, with targetOrigin *', () => {
    const sent: [unknown, string][] = [];
    const target = { postMessage: (m: unknown, o: string) => sent.push([m, o]) };
    expect(postToFrame(target, { type: 'scroll-to', sectionId: 'abc123' })).toBe(true);
    expect(postToFrame(target, { type: 'highlight', sectionId: null })).toBe(true);
    expect(postToFrame(target, { type: 'scroll-to', sectionId: 'BAD ID' } as never)).toBe(false);
    expect(postToFrame(null, { type: 'highlight', sectionId: null })).toBe(false);
    expect(sent).toEqual([[{ ...head, type: 'scroll-to', sectionId: 'abc123' }, '*'], [{ ...head, type: 'highlight', sectionId: null }, '*']]);
  });
});

describe('PreviewTokenKeeper', () => {
  function harness() {
    const timers = new FakeTimers();
    const calls: Subject<CmsPreviewTokenResponse>[] = [];
    let failNext = false;
    const keeper = new PreviewTokenKeeper(() => {
      if (failNext) {
        failNext = false;
        return throwError(() => new Error('down'));
      }
      const s = new Subject<CmsPreviewTokenResponse>();
      calls.push(s);
      return s;
    }, timers, () => timers.now);
    const answer = async (i: number, token: string, ttlMs: number) => {
      calls[i]!.next({ token, url: `/__preview/${token}`, expiresAt: new Date(timers.now + ttlMs).toISOString() });
      calls[i]!.complete();
      await flush();
    };
    return { keeper, timers, calls, answer, fail: () => (failNext = true) };
  }

  it('fetches at start and again a minute before expiry', async () => {
    const h = harness();
    h.keeper.start();
    await h.answer(0, 'a', 5 * 60_000);
    expect(h.keeper.url()).toBe('/__preview/a');
    expect(h.timers.delays).toEqual([5 * 60_000 - TOKEN_REFRESH_LEAD_MS]);
    h.timers.advance(5 * 60_000 - TOKEN_REFRESH_LEAD_MS);
    await flush();
    expect(h.calls).toHaveLength(2);
    expect(h.keeper.url()).toBe('/__preview/a'); // kept until the new one arrives
    await h.answer(1, 'b', 5 * 60_000);
    expect(h.keeper.url()).toBe('/__preview/b');
  });

  it('never refreshes sooner than the minimum, retries after a failure, stops cleanly', async () => {
    const h = harness();
    h.keeper.start();
    await h.answer(0, 'a', 20_000);
    expect(h.timers.delays).toEqual([TOKEN_REFRESH_MIN_MS]);
    h.fail();
    h.timers.advance(TOKEN_REFRESH_MIN_MS);
    await flush();
    expect(h.keeper.failed()).toBe(true);
    expect(h.timers.delays).toEqual([TOKEN_RETRY_MS]);
    h.keeper.stop();
    expect(h.timers.delays).toEqual([]);
    h.timers.advance(TOKEN_RETRY_MS * 4);
    expect(h.calls).toHaveLength(1);
  });

  it('an answer that arrives after stop() is ignored', async () => {
    const h = harness();
    h.keeper.start();
    h.keeper.stop();
    await h.answer(0, 'late', 300_000);
    expect(h.keeper.url()).toBeNull();
    expect(h.timers.delays).toEqual([]);
  });

  it('starts on the widest device that stays readable in the pane', () => {
    expect(fittingDevice(374)).toBe(390);
    expect(fittingDevice(560)).toBe(768);
    expect(fittingDevice(944)).toBe(1280);
    expect(fittingDevice(100)).toBe(390);
  });

  it('frames only the preview route with a token', () => {
    expect(isPreviewUrl('/__preview/eyJwIjoxfQ.abc_DEF-123')).toBe(true);
    expect(isPreviewUrl('/__preview/abc%2Edef.ghijklmn')).toBe(true);
    for (const bad of ['/__preview/', '/__preview/short', '/__preview/a/../../admin', '//evil.example/__preview/abcdefghij', 'https://evil.example/x', '/__preview/abcdefghij?x=1', 'javascript:alert(1)']) {
      expect(isPreviewUrl(bad), bad).toBe(false);
    }
  });
});

describe('PreviewPointer (what the frame is told about the selection)', () => {
  function pointer() {
    const sent: string[] = [];
    const p = new PreviewPointer((m) => {
      sent.push(`${m.type}:${m.sectionId}`);
      return true;
    });
    return { p, sent };
  }

  it('nothing reaches a loading frame; once rendered it highlights and scrolls to the selection', () => {
    const { p, sent } = pointer();
    p.select('abc123');
    expect(sent).toEqual([]);
    p.rendered('abc123');
    expect(sent).toEqual(['highlight:abc123', 'scroll-to:abc123']);
  });

  it('an autosave reload highlights again but keeps the owner\'s scroll position (#y=)', () => {
    const { p, sent } = pointer();
    p.rendered('abc123');
    sent.length = 0;
    p.reloading();
    p.rendered('abc123');
    expect(sent).toEqual(['highlight:abc123']);
  });

  it('a new selection scrolls; a section clicked in the frame does not', () => {
    const { p, sent } = pointer();
    p.rendered(null);
    p.select('def456');
    p.clicked('ghi789');
    p.select('ghi789');
    expect(sent).toEqual(['highlight:null', 'highlight:def456', 'scroll-to:def456', 'highlight:ghi789']);
  });

  it('a selection made while the frame reloads is scrolled to once it has rendered; clearing it allows scrolling back', () => {
    const { p, sent } = pointer();
    p.rendered('abc123');
    p.reloading();
    p.select('def456');
    p.rendered('def456');
    p.select(null);
    p.select('abc123');
    expect(sent).toEqual([
      'highlight:abc123', 'scroll-to:abc123', 'highlight:def456', 'scroll-to:def456', 'highlight:null', 'highlight:abc123', 'scroll-to:abc123',
    ]);
  });
});
