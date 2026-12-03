import { Global, Module } from '@nestjs/common';
import { LoggedInGuard } from './session.guard.js';
import { SessionService } from './session.service.js';

@Global()
@Module({ providers: [SessionService, LoggedInGuard], exports: [SessionService, LoggedInGuard] })
export class SessionModule {}
