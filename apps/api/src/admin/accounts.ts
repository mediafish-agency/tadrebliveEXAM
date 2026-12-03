/**
 * Admin accounts (03 D6): created and reset only by the server command (cli/admin.ts), checked at login. A login
 * needs the password AND a fresh authenticator code; every failure looks the same to the caller.
 */
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { secretBox } from '../core/crypto/secret-box.js';
import { database } from '../db/db.js';
import { adminAudit, adminSession, adminUser } from '../db/schema.js';
import { hashIp } from '../session/session.service.js';
import { generatePassword, hashPassword, verifyPassword } from './password.js';
import { newTotpSecret, normalizeTotpCode, openTotpState, otpauthUrl, sealTotpState, verifyTotp } from './totp.js';

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();
export const isEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

export interface NewCredentials {
  email: string;
  password: string;
  /** base32, for typing into an authenticator app */
  totpSecret: string;
  otpauth: string;
}

/**
 * A new admin, or new credentials for an existing one (`reset`: a lost phone or password). Reset also re-enables the
 * account and ends its sessions. Throws when `create` finds the email taken or `reset` does not find it.
 */
export async function issueCredentials(rawEmail: string, mode: 'create' | 'reset'): Promise<NewCredentials> {
  const email = normalizeEmail(rawEmail);
  if (!isEmail(email)) throw new Error(`not an email: ${rawEmail}`);
  const password = generatePassword(14);
  const passwordHash = await hashPassword(password);
  const totpSecret = newTotpSecret();
  await database().db.transaction(async (tx) => {
    const [found] = await tx.select({ id: adminUser.id }).from(adminUser).where(eq(adminUser.email, email));
    if (mode === 'create' && found) throw new Error(`${email} already exists (use reset)`);
    if (mode === 'reset' && !found) throw new Error(`no admin ${email}`);
    const id = found
      ? found.id
      : (await tx.insert(adminUser).values({ email, passwordHash }).returning({ id: adminUser.id }))[0]!.id;
    const totpSealed = sealTotpState(secretBox(), id, { v: 1, secret: totpSecret, lastStep: null });
    await tx.update(adminUser).set({ passwordHash, totpSealed, disabled: false }).where(eq(adminUser.id, id));
    await tx.delete(adminSession).where(eq(adminSession.adminId, id));
    await tx.insert(adminAudit).values({ adminId: id, action: mode === 'create' ? 'admin_created' : 'admin_reset', detail: { email, by: 'cli' } });
  });
  return { email, password, totpSecret, otpauth: otpauthUrl(email, totpSecret) };
}

/** Turn an admin off and end its sessions. False when there is no such admin. */
export async function disableAdmin(rawEmail: string): Promise<boolean> {
  const email = normalizeEmail(rawEmail);
  return database().db.transaction(async (tx) => {
    const [row] = await tx.update(adminUser).set({ disabled: true }).where(eq(adminUser.email, email)).returning({ id: adminUser.id });
    if (!row) return false;
    await tx.delete(adminSession).where(eq(adminSession.adminId, row.id));
    await tx.insert(adminAudit).values({ adminId: row.id, action: 'admin_disabled', detail: { email, by: 'cli' } });
    return true;
  });
}

/** A hash of a random password: unknown emails cost the same scrypt as known ones (no timing oracle). */
let decoy: Promise<string> | null = null;
const decoyHash = (): Promise<string> => (decoy ??= hashPassword(randomBytes(16).toString('hex')));

export type LoginCheck = { ok: true; id: number; email: string } | { ok: false; adminId: number | null };

/**
 * Password, then the authenticator code (6 digits, not replayed). On success the accepted step is sealed back
 * (compare-and-set on the old value: two requests racing with one code cannot both win).
 */
export async function checkLogin(rawEmail: string, password: string, rawCode: string): Promise<LoginCheck> {
  const email = normalizeEmail(rawEmail);
  const { db } = database();
  const [row] = await db.select().from(adminUser).where(eq(adminUser.email, email));
  const passwordOk = await verifyPassword(password, row?.passwordHash ?? (await decoyHash()));
  if (!row || row.disabled || !passwordOk || !row.totpSealed) return { ok: false, adminId: row?.id ?? null };
  const box = secretBox();
  const state = openTotpState(box, row.id, row.totpSealed);
  const check = state ? verifyTotp(state.secret, normalizeTotpCode(rawCode), Date.now(), state.lastStep) : null;
  if (!state || !check?.ok) return { ok: false, adminId: row.id };
  const resealed = sealTotpState(box, row.id, { ...state, lastStep: check.step });
  const won = await db.update(adminUser)
    .set({ totpSealed: resealed, lastLoginAt: new Date() })
    .where(and(eq(adminUser.id, row.id), eq(adminUser.totpSealed, row.totpSealed)))
    .returning({ id: adminUser.id });
  return won.length ? { ok: true, id: row.id, email: row.email } : { ok: false, adminId: row.id };
}

/** One audit row; `req` gives the (keyed-hash) IP. */
export async function audit(action: string, adminId: number | null, detail: Record<string, unknown> = {}, req?: Request): Promise<void> {
  await database().db.insert(adminAudit).values({ action, adminId, detail, ipHash: req?.ip ? hashIp(req.ip) : null });
}
