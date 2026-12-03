/**
 * The site's first content (cms/first-content.ts), on the server:
 *
 *   npm run content -- seed    adds the first pages, header, footer and SEO defaults that do not exist yet, as drafts
 *
 * Nothing is published and nothing that exists is changed. Then, in the admin site: review and publish the pages in
 * the order printed, then «القوائم والتذييل» and the SEO defaults (each links only to what is live before it).
 */
import { seedFirstContent } from '../cms/first-content.js';
import { closeDatabase, database } from '../db/db.js';

try {
  if (process.argv[2] !== 'seed') {
    console.error('usage: npm run content -- seed');
    process.exitCode = 2;
  } else {
    const { added, kept } = await seedFirstContent(database().db);
    for (const a of added) console.log(`added as a draft: ${a}`);
    for (const k of kept) console.log(`already there, left as it is: ${k}`);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
