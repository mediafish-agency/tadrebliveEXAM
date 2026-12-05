import { Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module.js';
import { CartModule } from './cart/cart.controller.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { CmsModule } from './cms/cms.module.js';
import { CsrfGuard } from './core/http/csrf.guard.js';
import { closeDatabase } from './db/db.js';
import { FilesModule } from './files/files.controller.js';
import { HealthModule } from './health/health.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { LearnModule } from './learn/learn.controller.js';
import { SessionModule } from './session/session.module.js';
import { UpstreamModule } from './upstream.module.js';
import { SitePreviewModule } from './site-preview/site-preview.module.js';

/**
 * Routes are declared with full paths ('api/...') on each controller. Global guards: CSRF on every non-GET, then a
 * per-IP rate limit (in memory: one BFF process, 03 D9). The per-phone and per-identifier limits of 05 §3 are in
 * the identity routes (core/rate-limit.ts).
 */
@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    UpstreamModule, SessionModule, HealthModule, FilesModule, IdentityModule, AdminModule, CatalogModule, CmsModule, SitePreviewModule, LearnModule, CartModule,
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
