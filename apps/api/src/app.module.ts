import { Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { CsrfGuard } from './core/http/csrf.guard.js';
import { closeDatabase } from './db/db.js';
import { FilesModule } from './files/files.controller.js';
import { HealthModule } from './health/health.module.js';
import { SessionModule } from './session/session.module.js';
import { UpstreamModule } from './upstream.module.js';

/**
 * Routes are declared with full paths ('api/...') on each controller. Global guards: CSRF on every non-GET, then a
 * per-IP rate limit (in memory: one BFF process, 03 D9). The per-phone limits of 05 §3 come with the M2 routes.
 */
@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    UpstreamModule, SessionModule, HealthModule, FilesModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await closeDatabase();
  }
}
