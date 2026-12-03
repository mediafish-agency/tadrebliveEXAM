/** Access log (05 §9): one JSON line per request in production, never the query string (it may carry a code). */
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const logger = new Logger('http');
const RID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export function requestLog(req: Request, res: Response, next: NextFunction): void {
  const started = process.hrtime.bigint();
  // reuse Caddy's id only from loopback ('trust proxy' is loopback too)
  const incoming = req.header('x-request-id');
  const rid = incoming && RID_RE.test(incoming) && /^(::ffff:)?127\.|^::1$/.test(req.socket.remoteAddress ?? '') ? incoming : randomUUID();
  res.setHeader('x-request-id', rid);
  res.on('finish', () => {
    if (req.path === '/api/health') return;
    const entry = { rid, method: req.method, path: req.path, status: res.statusCode, ms: Number((process.hrtime.bigint() - started) / 1_000_000n) };
    if (res.statusCode >= 500) logger.error(entry);
    else logger.log(entry);
  });
  next();
}
