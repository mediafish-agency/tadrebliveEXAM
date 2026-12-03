import type { TuiDay } from '@taiga-ui/cdk';
import { type CountryCode, parsePhoneNumberFromString } from 'libphonenumber-js/min';
import { toLatinDigits } from '../../core/digits';

/** A phone as the registration steps send it (APP account-signup.ts, parent-account-information.ts). */
export interface Phone {
  phone_e164: string;
  phone_country_code: string;
  phone_local: string;
}

/**
 * The app's check (libphonenumber `isValid()` for the picked country): E.164, the picked ISO code, the national digits.
 * null = not a valid number yet.
 */
export function toPhone(raw: string, country: string): Phone | null {
  const p = parsePhoneNumberFromString(toLatinDigits(raw), country as CountryCode);
  return p?.isValid() ? { phone_e164: p.number, phone_country_code: country.toUpperCase(), phone_local: p.nationalNumber } : null;
}

/** APP account-otp-verify.ts: the last 4 digits shown, the rest as `*` in threes: "+20 *** *** 4567". */
export function maskPhone(e164: string): string {
  const p = parsePhoneNumberFromString(e164);
  if (!p) return e164;
  const n = p.nationalNumber;
  const hidden = '*'.repeat(Math.max(0, n.length - 4)).replace(/(\*{3})(?=\*)/g, '$1 ');
  return [`+${p.countryCallingCode}`, hidden, n.slice(-4)].filter(Boolean).join(' ');
}

const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;

/** APP account-password-setup.ts validators (Odoo itself asks only for 8+ characters). */
export function passwordChecks(pw: string, confirm: string): { length: boolean; english: boolean; spaces: boolean; match: boolean } {
  return { length: pw.length >= 8, english: !ARABIC.test(pw), spaces: !/\s/.test(pw), match: pw !== '' && pw === confirm };
}

/** APP account-password-setup.ts strength meter, advisory only: 1 weak … 4 strong. */
export function passwordStrength(pw: string): 1 | 2 | 3 | 4 {
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d\s]/].filter((r) => r.test(pw)).length;
  const score = Number(pw.length >= 8) + Number(pw.length >= 12) + Number(classes >= 2) + Number(classes >= 3);
  return Math.max(1, score) as 1 | 2 | 3 | 4;
}

/** APP account-information.ts MIN_AGE_YEARS: 6 years old on `today`. */
export const oldEnough = (dob: TuiDay, today: TuiDay): boolean => !dob.dayAfter(today.append({ year: -6 }));

/** APP account-more-contact.ts EMAIL_RE, on the trimmed value. */
export const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
