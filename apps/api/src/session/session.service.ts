/**
 * Server-side sessions (03 D2, 05 §3): an opaque 256-bit id in `__Host-exam_sid` (HttpOnly, Secure, SameSite=Lax,
 * Path=/); the row is keyed by sha256(id). Lifetime 30 days from login, ended after 12 h idle. Logout deletes the
 * row only: the Moodle token is shared with the app and is never revoked here.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { eq, lt, or } from 'drizzle-orm';
import type { CookieOptions, Request, Response } from 'express';
import { env, isProd } from '../config/env.js';
import { SecretBoxError, secretBox, sessionAad } from '../core/crypto/secret-box.js';
import { database } from '../db/db.js';
import { session, type SessionRow } from '../db/schema.js';

export const SESSION_IDLE_MS = 12 * 3600_000;
export const SESSION_MAX_MS = 30 * 86_400_000;
const TOUCH_EVERY_MS = 60_000;

/** `__Host-` requires Secure, so plain-http development uses a non-prefixed name (ECMS auth/cookies.ts). */
export const sessionCookieName = (): string => (isProd() ? '__Host-exam_sid' : 'exam_sid');
const cookieOptions = (): CookieOptions => ({ httpOnly: true, secure: isProd(), sameSite: 'lax', path: '/' });

export const hashSessionId = (sid: string): string => createHash('sha256').update(sid).digest('hex');

export interface SessionInit {
  lang: 'ar' | 'en';
  moodleUserId?: number | null;
  moodleToken?: string | null;
  deviceToken?: string | null;
  data?: Record<string, unknown>;
}

export class ExamSession {
  constructor(private readonly row: SessionRow) {}
  get idHash(): string {
    return this.row.idHash;
  }
  get moodleUserId(): number | null {
    return this.row.moodleUserId;
  }
  get lang(): 'ar' | 'en' {
    return this.row.lang === 'en' ? 'en' : 'ar';
  }
  get data(): Readonly<Record<string, unknown>> {
    return this.row.data;
  }
  moodleToken(): string | null {
    return this.row.moodleToken ? secretBox().open(this.row.moodleToken, sessionAad(this.row.idHash, 'moodle_token')).plain : null;
  }
  deviceToken(): string | null {
    return this.row.deviceToken ? secretBox().open(this.row.deviceToken, sessionAad(this.row.idHash, 'device_token')).plain : null;
  }
}

function readCookie(req: Request): string | null {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[sessionCookieName()];
  return typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
}

@Injectable()
export class SessionService implements OnModuleInit, OnModuleDestroy {
  private sweeper: NodeJS.Timeout | null = null;

  onModuleInit(): void {
    this.sweeper = setInterval(() => void this.purgeExpired().catch(() => undefined), 3600_000);
    this.sweeper.unref();
  }

  onModuleDestroy(): void {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  /** A new session; any session the request already carries is deleted first (id rotation at login). */
  async create(req: Request, res: Response, init: SessionInit): Promise<ExamSession> {
    await this.destroy(req, res);
    const sid = randomBytes(32).toString('base64url');
    const idHash = hashSessionId(sid);
    const box = secretBox();
    const [row] = await database().db.insert(session).values({
      idHash,
      moodleUserId: init.moodleUserId ?? null,
      moodleToken: init.moodleToken ? box.seal(init.moodleToken, sessionAad(idHash, 'moodle_token')) : null,
      deviceToken: init.deviceToken ? box.seal(init.deviceToken, sessionAad(idHash, 'device_token')) : null,
      lang: init.lang,
      data: init.data ?? {},
      ipHash: req.ip ? hashIp(req.ip) : null,
    }).returning();
    res.cookie(sessionCookieName(), sid, { ...cookieOptions(), maxAge: SESSION_MAX_MS });
    return new ExamSession(row!);
  }

  /**
   * The request's live session, or null (unknown, idle for 12 h, older than 30 days, or sealed with a key that is no
   * longer configured, e.g. after a rotation dropped it: such a row is deleted).
   */
  async load(req: Request): Promise<ExamSession | null> {
    const sid = readCookie(req);
    if (!sid) return null;
    const idHash = hashSessionId(sid);
    const { db } = database();
    const [row] = await db.select().from(session).where(eq(session.idHash, idHash));
    if (!row) return null;
    const now = Date.now();
    if (now - row.lastSeenAt.getTime() > SESSION_IDLE_MS || now - row.createdAt.getTime() > SESSION_MAX_MS || !readable(row)) {
      await db.delete(session).where(eq(session.idHash, idHash));
      return null;
    }
    if (now - row.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
      row.lastSeenAt = new Date(now);
      await db.update(session).set({ lastSeenAt: row.lastSeenAt }).where(eq(session.idHash, idHash));
    }
    return new ExamSession(row);
  }

  /** Replace the per-session data (merge is the caller's job: it knows its keys). */
  async setData(s: ExamSession, data: Record<string, unknown>): Promise<void> {
    await database().db.update(session).set({ data }).where(eq(session.idHash, s.idHash));
  }

  async destroy(req: Request, res: Response): Promise<void> {
    const sid = readCookie(req);
    if (sid) await database().db.delete(session).where(eq(session.idHash, hashSessionId(sid)));
    res.clearCookie(sessionCookieName(), cookieOptions());
  }

  /** End a session whose Moodle token died (`invalidtoken`): the student logs in again (03 D2). */
  async endById(idHash: string): Promise<void> {
    await database().db.delete(session).where(eq(session.idHash, idHash));
  }

  async purgeExpired(): Promise<number> {
    const now = Date.now();
    const gone = await database().db.delete(session).where(or(
      lt(session.lastSeenAt, new Date(now - SESSION_IDLE_MS)),
      lt(session.createdAt, new Date(now - SESSION_MAX_MS)),
    )).returning({ idHash: session.idHash });
    return gone.length;
  }
}

/** Can the current keys open the row's sealed tokens? One that cannot would fail every request it is used on. */
function readable(row: SessionRow): boolean {
  try {
    const s = new ExamSession(row);
    s.moodleToken();
    s.deviceToken();
    return true;
  } catch (e) {
    if (e instanceof SecretBoxError) return false;
    throw e;
  }
}

/** Keyed hash of a client IP for the audit trail (05 §9): not reversible by hashing the IPv4 space. */
export function hashIp(ip: string): string {
  return createHmac('sha256', Buffer.from(env().EXAM_SECRET_KEY, 'base64')).update(`ip:${ip}`).digest('hex').slice(0, 32);
}
