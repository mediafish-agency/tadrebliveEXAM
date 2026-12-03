/**
 * GET /api/files/<path>: a Moodle pluginfile streamed with the session's token added server-side (05 §3: the token
 * never reaches the browser; the app puts it in the URL, the web must not). The host is always MOODLE_URL.
 * Every answer is sandboxed (CSP `sandbox`, nosniff), and a type that can run script is sent as a download: a file
 * uploaded to Moodle must never execute on exam.tadreb.live.
 */
import { Readable } from 'node:stream';
import { Controller, Get, Module, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { apiError } from '../core/http/errors.js';
import { MoodleClient } from '../moodle/moodle-client.js';
import { CurrentSession, LoggedInGuard } from '../session/session.guard.js';
import type { ExamSession } from '../session/session.service.js';

const PREFIX = '/api/files/';
/** types a browser could run as a document */
const ACTIVE_TYPE = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml)/i;

export function fileHeaders(contentType: string | null, contentLength: string | null): Record<string, string> {
  const type = contentType || 'application/octet-stream';
  const h: Record<string, string> = {
    'content-type': type,
    'cache-control': 'private, max-age=300',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
  };
  if (contentLength && /^\d+$/.test(contentLength)) h['content-length'] = contentLength;
  if (ACTIVE_TYPE.test(type)) h['content-disposition'] = 'attachment';
  return h;
}

@Controller('api/files')
@UseGuards(LoggedInGuard)
export class FilesController {
  constructor(private readonly moodle: MoodleClient) {}

  @Get('*path')
  async file(@Req() req: Request, @Res() res: Response, @CurrentSession() s: ExamSession): Promise<void> {
    const token = s.moodleToken();
    if (!token) throw apiError(401, 'login_required');
    const url = this.moodle.fileUrl(req.path.slice(PREFIX.length), new URL(req.originalUrl, 'http://x').searchParams, token);
    if (!url) throw apiError(404, 'not_found');
    let up: globalThis.Response;
    try {
      up = await this.moodle.file(url);
    } catch {
      throw apiError(502, 'upstream_unavailable');
    }
    if (up.status !== 200 || !up.body) {
      await up.body?.cancel().catch(() => undefined);
      throw apiError(up.status === 404 ? 404 : 502, up.status === 404 ? 'not_found' : 'upstream_unavailable');
    }
    res.status(200).set(fileHeaders(up.headers.get('content-type'), up.headers.get('content-length')));
    Readable.fromWeb(up.body as import('node:stream/web').ReadableStream).on('error', () => res.destroy()).pipe(res);
  }
}

@Module({ controllers: [FilesController] })
export class FilesModule {}
