import { Module } from '@nestjs/common';
import { RateLimiter } from '../core/rate-limit.js';
import { AuthController } from './auth.controller.js';
import { IdentityService, TURNSTILE, turnstileFromEnv } from './identity.service.js';
import { ProfileController } from './profile.controller.js';
import { LookupsController, RegisterController } from './register.controller.js';

@Module({
  controllers: [RegisterController, LookupsController, AuthController, ProfileController],
  providers: [IdentityService, { provide: RateLimiter, useValue: new RateLimiter() }, { provide: TURNSTILE, useValue: turnstileFromEnv }],
})
export class IdentityModule {}
