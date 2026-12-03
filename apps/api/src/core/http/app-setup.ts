// Copied from ECMS Pro apps/api/src/core/http/app-setup.ts (commit 22554e87), changed: the request context of the copied CMS (request-context.ts), and Cache-Control: no-store on every answer.
/** Express-level setup shared by main.ts and the integration tests. */
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { requestContext } from '../request-context.js';
import { drainOnClose } from './drain.js';

export function configureApp(app: NestExpressApplication): NestExpressApplication {
  // Caddy runs on the same box: trust X-Forwarded-* only from loopback (req.hostname / req.ip).
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false }));
  // answers depend on the session: a browser-cached 410 hid a live registration on reload (files set their own)
  app.use((_req: unknown, res: { setHeader(n: string, v: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(cookieParser());
  app.use(requestContext);
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();
  // app.close() waits for the requests in flight, never for idle keep-alive connections (see drain.ts)
  drainOnClose(app.getHttpServer());
  return app;
}
