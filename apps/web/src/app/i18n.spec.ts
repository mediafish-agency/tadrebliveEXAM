import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const web = join(import.meta.dirname, '../..');
const lang = (l: string) => JSON.parse(readFileSync(join(web, `public/i18n/${l}.json`), 'utf8')) as Record<string, unknown>;
const has = (o: Record<string, unknown>, key: string) => key.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], o) !== undefined;
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? sources(join(dir, d.name)) : d.name.endsWith('.ts') && !d.name.endsWith('.spec.ts') ? [readFileSync(join(dir, d.name), 'utf8')] : []));

describe('public/i18n', () => {
  it('has every key the code names, in Arabic and in English', () => {
    const code = sources(join(web, 'src/app')).join('\n');
    const keys = new Set([...code.matchAll(/'((?:app|common|id|login|forgot|password|account|register|learn|cart|errors)\.[a-z0-9_]*[a-z])'/g)].map((m) => m[1]!));
    for (const step of ['identify', 'phone', 'code', 'password']) keys.add(`forgot.next_${step}`); // 'forgot.next_' + step()
    for (const m of code.match(/const KNOWN = new Set\(\[([^\]]+)\]/)![1]!.matchAll(/'([a-z_]+)'/g)) keys.add(`errors.${m[1]}`);
    for (const m of code.match(/const SUBSTATUS = new Set\(\[([^\]]+)\]/)![1]!.matchAll(/'([a-z_]+)'/g)) keys.add(`learn.substatus_${m[1]}`); // `learn.substatus_${key}`
    // `learn.${unit}${n === 1 ? '' : 's'}` (learn.ts formatTime)
    for (const m of code.match(/const UNITS = \[(.+)\] as const/)![1]!.matchAll(/'([a-z]+)'/g)) keys.add(`learn.${m[1]}`).add(`learn.${m[1]}s`);
    keys.add('errors.unknown');
    expect(keys.size).toBeGreaterThan(40);
    for (const l of ['ar', 'en']) expect([...keys].filter((k) => !has(lang(l), k)), l).toEqual([]);
  });
});

describe('projects/admin/public/i18n', () => {
  it('has every key the admin code names, in Arabic and in English', () => {
    const admin = join(web, 'projects/admin');
    const words = (l: string) => JSON.parse(readFileSync(join(admin, `public/i18n/${l}.json`), 'utf8')) as Record<string, unknown>;
    const code = sources(join(admin, 'src/app')).join('\n');
    const keys = new Set([...code.matchAll(/'((?:app|common|login|courses|errors)\.[a-z_]*[a-z])'/g)].map((m) => m[1]!));
    for (const m of code.match(/const ADMIN_ERRORS[^=]*= new Set\(\[([^\]]+)\]/)![1]!.matchAll(/'([a-z_]+)'/g)) keys.add(`errors.${m[1]}`);
    keys.add('errors.unknown');
    expect(keys.size).toBeGreaterThan(40);
    for (const l of ['ar', 'en']) expect([...keys].filter((k) => !has(words(l), k)), l).toEqual([]);
  });
});
