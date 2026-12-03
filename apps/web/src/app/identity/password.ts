/**
 * Odoo's rules for a new password (REG _pwd_policy_error: 8+ characters, no spaces; change_password: not the current
 * one), checked before the call so the student sees why. Moodle's own policy can still refuse it (`rejected`).
 * Returns an i18n key, or null when the pair is fine.
 */
export function passwordProblem(next: string, confirm: string, current?: string): string | null {
  if (next.length < 8) return 'password.too_short';
  if (/\s/.test(next)) return 'password.spaces';
  if (current !== undefined && next === current) return 'password.same';
  if (next !== confirm) return 'password.mismatch';
  return null;
}
