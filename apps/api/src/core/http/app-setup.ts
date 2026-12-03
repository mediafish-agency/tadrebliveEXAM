// Copied from ECMS Pro apps/api/src/core/http/app-setup.ts (commit 22554e87), unchanged.
/** Express-level setup shared by main.ts and the integration tests. */
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { drainOnClose } from './drain.js';

export function configureApp(app: NestExpressApplication): NestExpressApplication {
  // Caddy runs on the same box: trust X-Forwarded-* only from loopback (req.hostname / req.ip).
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();
  // app.close() waits for the requests in flight, never for idle keep-alive connections (see drain.ts)
  drainOnClose(app.getHttpServer());
  return app;
}
