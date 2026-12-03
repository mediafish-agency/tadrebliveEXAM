/**
 * Admin accounts for admin.exam.tadreb.live (03 D6), on the server only:
 *
 *   npm run admin -- create <email>    a new admin: prints a password and an authenticator secret, once
 *   npm run admin -- reset <email>     new password and secret (lost phone or password); ends its sessions
 *   npm run admin -- disable <email>   turns it off and ends its sessions
 *
 * The printed values go to that person only (in person or a password manager), never into chat or tickets.
 * Every change is written to admin_audit (`by: 'cli'`).
 */
import { closeDatabase } from '../db/db.js';
import { disableAdmin, issueCredentials } from '../admin/accounts.js';

const USAGE = 'usage: npm run admin -- create|reset|disable <email>';
const [command, email] = process.argv.slice(2);

try {
  if (!email || !['create', 'reset', 'disable'].includes(command ?? '')) {
    console.error(USAGE);
    process.exitCode = 2;
  } else if (command === 'disable') {
    const done = await disableAdmin(email);
    console.log(done ? `${email} disabled; its sessions ended` : `no admin ${email}`);
    if (!done) process.exitCode = 1;
  } else {
    const c = await issueCredentials(email, command as 'create' | 'reset');
    console.log(`${command === 'create' ? 'created' : 'reset'}: ${c.email}`);
    console.log(`  password:            ${c.password}`);
    console.log(`  authenticator key:   ${c.totpSecret}`);
    console.log(`  or as a QR / link:   ${c.otpauth}`);
    console.log('Give these to that person only. They are not stored in readable form and cannot be shown again.');
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
