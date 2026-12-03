import { Module } from '@nestjs/common';
import { RateLimiter } from '../core/rate-limit.js';
import { AdminAuthController } from './admin-auth.controller.js';
import { AdminGuard } from './admin.guard.js';
import { AdminSessionService } from './admin-session.service.js';

/** admin.exam.tadreb.live's API (03 D6): every route under /api/admin, CSRF-checked against ADMIN_ORIGIN. */
@Module({
  controllers: [AdminAuthController],
  providers: [AdminSessionService, AdminGuard, { provide: RateLimiter, useValue: new RateLimiter() }],
  exports: [AdminSessionService, AdminGuard],
})
export class AdminModule {}
