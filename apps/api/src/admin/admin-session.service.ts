/**
 * Admin sessions (03 D6, 05 §3): like the student session (session/session.service.ts) — an opaque 256-bit id, the
 * row keyed by its sha256 — but in its own cookie, set by admin.exam.tadreb.live only (host-only `__Host-`: never
 * sent to exam.tadreb.live), ended after 8 h idle and 24 h at most. A disabled admin's sessions stop at once.
 */
import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { eq, lt, or } from 'drizzle-orm';
import type { CookieOptions, Request, Response } from 'express';
import { isProd } from '../config/env.js';
import { database } from '../db/db.js';
import { adminSession, adminUser } from '../db/schema.js';
import { hashIp, hashSessionId } from '../session/session.service.js';

export const ADMIN_IDLE_MS = 8 * 3600_000;
export const ADMIN_MAX_MS = 24 * 3600_000;
const TOUCH_EVERY_MS = 60_000;

export const adminCookieName = (): string => (isProd() ? '__Host-exam_admin' : 'exam_admin');
const cookieOptions = (): CookieOptions => ({ httpOnly: true, secure: isProd(), sameSite: 'strict', path: '/' });

export interface CurrentAdminInfo {
  id: number;
  email: string;
}

function readCookie(req: Request): string | null {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[adminCookieName()];
  return typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : null;
}

@Injectable()
export class AdminSessionService {
  /**
   * A new session for the admin; any session the request carries is ended first (id rotation at login), and expired
   * rows of every admin are swept (logins are rare: no timer needed).
   */
  async create(req: Request, res: Response, adminId: number): Promise<void> {
    await this.destroy(req, res);
    const now = Date.now();
    const { db } = database();
    await db.delete(adminSession).where(or(lt(adminSession.lastSeenAt, new Date(now - ADMIN_IDLE_MS)), lt(adminSession.createdAt, new Date(now - ADMIN_MAX_MS))));
    const sid = randomBytes(32).toString('base64url');
    await db.insert(adminSession).values({ idHash: hashSessionId(sid), adminId, ipHash: req.ip ? hashIp(req.ip) : null });
    res.cookie(adminCookieName(), sid, { ...cookieOptions(), maxAge: ADMIN_MAX_MS });
  }

  /** The request's admin, or null (no session, idle 8 h, older than 24 h, or the admin was disabled). */
  async load(req: Request): Promise<CurrentAdminInfo | null> {
    const sid = readCookie(req);
    if (!sid) return null;
    const idHash = hashSessionId(sid);
    const { db } = database();
    const [row] = await db
      .select({ createdAt: adminSession.createdAt, lastSeenAt: adminSession.lastSeenAt, id: adminUser.id, email: adminUser.email, disabled: adminUser.disabled })
      .from(adminSession).innerJoin(adminUser, eq(adminUser.id, adminSession.adminId))
      .where(eq(adminSession.idHash, idHash));
    if (!row) return null;
    const now = Date.now();
    if (row.disabled || now - row.lastSeenAt.getTime() > ADMIN_IDLE_MS || now - row.createdAt.getTime() > ADMIN_MAX_MS) {
      await db.delete(adminSession).where(eq(adminSession.idHash, idHash));
      return null;
    }
    if (now - row.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
      await db.update(adminSession).set({ lastSeenAt: new Date(now) }).where(eq(adminSession.idHash, idHash));
    }
    return { id: row.id, email: row.email };
  }

  async destroy(req: Request, res: Response): Promise<void> {
    const sid = readCookie(req);
    if (sid) await database().db.delete(adminSession).where(eq(adminSession.idHash, hashSessionId(sid)));
    res.clearCookie(adminCookieName(), cookieOptions());
  }
}
