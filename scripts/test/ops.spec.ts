/**
 * scripts/deploy.sh rehearsed on this machine (pattern: ECMS Pro scripts/test/deploy.spec.ts): a temp directory is
 * the VPS, stand-ins replace ssh, rsync, sudo, chown, systemctl and journalctl, and each release is a fake whose API is
 * healthy or not and whose migration passes or fails. Proves the M1 criterion "deploy.sh deploys and rolls back on a
 * failed health check" without reaching any server. Plus: deploy/api.env.example lists every env key.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import '../../apps/api/test/test-env.js';
import { ENV_KEYS } from '../../apps/api/src/config/env.js';

const ROOT = resolve(__dirname, '../..');
const T = mkdtempSync(join(tmpdir(), 'exam-deploy-'));
const BIN = join(T, 'bin');
const VPS = join(T, 'vps');
const STATE = join(T, 'state');
let port = 0;

const STANDINS: Record<string, string> = {
  // ssh [-o x]… host command…  → the command, here
  ssh: 'while [ "$1" = -o ]; do shift 2; done; shift; exec bash -c "$*"',
  // rsync -az --delete SRC/ HOST:DEST/  → a local copy
  rsync: 'src=${@: -2:1}; dst=${@: -1}; dst=${dst#*:}; mkdir -p "$dst" && cp -a "$src/." "$dst/"',
  sudo: '[ "$1" = -u ] && shift 2; exec "$@"',
  chown: 'exit 0',
  journalctl: 'exit 0',
  systemctl: [
    'case "$1 $2" in',
    '  "restart exam-api") [ -f "$FAKE_STATE/pid" ] && kill "$(cat "$FAKE_STATE/pid")" 2>/dev/null; sleep 0.3',
    '    cd "$EXAM_HOME/current/apps/api" && { node dist/main.js </dev/null >>"$FAKE_STATE/api.log" 2>&1 & echo $! > "$FAKE_STATE/pid"; } ;;',
    '  "is-active exam-backup") cat "$FAKE_STATE/backup" 2>/dev/null || echo inactive ;;',
    'esac',
  ].join('\n'),
};

let n = 0;
/** A fake .deploy/ whose API answers the health check (or exits) and whose migration passes (or fails). */
function release(o: { healthy?: boolean; migrates?: boolean } = {}): { dir: string; version: string } {
  const version = `v${++n}`;
  const dir = join(T, `src-${version}`);
  mkdirSync(join(dir, 'apps/api/dist/cli'), { recursive: true });
  writeFileSync(join(dir, 'VERSION'), `${version}\n`);
  writeFileSync(join(dir, 'apps/api/dist/main.js'), o.healthy === false
    ? 'process.exit(1)'
    : "require('node:http').createServer((q, s) => s.end('{\"ok\":true}')).listen(+process.env.FAKE_PORT, '127.0.0.1')");
  writeFileSync(join(dir, 'apps/api/dist/cli/migrate.js'), o.migrates === false ? 'process.exit(3)' : "console.log('migrations applied')");
  return { dir, version };
}

function deploy(args: string[], src?: string): { status: number | null; out: string } {
  // release names are second timestamps: never two uploads in the same second
  spawnSync('sleep', ['1.05']);
  const r = spawnSync('bash', [join(ROOT, 'scripts/deploy.sh'), ...args], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${BIN}:${process.env.PATH}`, DEPLOY_HOST: 'exam@vps.test', EXAM_HOME: VPS,
      API_ENV: join(T, 'api.env'), API_HEALTH: `http://127.0.0.1:${port}/api/health`, HEALTH_WAIT: '5',
      DEPLOY_SRC: src ?? '', FAKE_STATE: STATE, FAKE_PORT: String(port),
    },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
const live = (): string => readFileSync(join(readlinkSync(join(VPS, 'current')), 'VERSION'), 'utf8').trim();
const releases = (): string[] => readdirSync(join(VPS, 'releases')).filter((d) => /^2\d{13}$/.test(d));

beforeAll(async () => {
  mkdirSync(BIN);
  mkdirSync(join(VPS, 'releases'), { recursive: true });
  mkdirSync(STATE);
  writeFileSync(join(T, 'api.env'), 'NODE_ENV=production\n');
  for (const [name, body] of Object.entries(STANDINS)) {
    writeFileSync(join(BIN, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(BIN, name), 0o755);
  }
  port = await new Promise<number>((r) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => r(p));
    });
  });
});

afterAll(() => {
  if (existsSync(join(STATE, 'pid'))) spawnSync('kill', [readFileSync(join(STATE, 'pid'), 'utf8').trim()]);
  rmSync(T, { recursive: true, force: true });
});

describe('scripts/deploy.sh (local rehearsal)', () => {
  it('a first deploy goes live and answers the health check', () => {
    const r = deploy(['--skip-build'], release().dir);
    expect(r.status, r.out).toBe(0);
    expect(live()).toBe('v1');
    expect(r.out).toContain('exam-api healthy: v1');
  });

  it('a release that fails its health check is rolled back and removed', () => {
    const before = releases();
    const r = deploy(['--skip-build'], release({ healthy: false }).dir);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('exam-api UNHEALTHY');
    expect(r.out).toContain('rolled back: v1');
    expect(live()).toBe('v1');
    expect(releases()).toEqual(before);
  });

  it('a failed migration switches nothing and leaves no release behind', () => {
    const before = releases();
    const r = deploy(['--skip-build'], release({ migrates: false }).dir);
    expect(r.status, r.out).toBe(1);
    expect(r.out).toContain('MIGRATION FAILED');
    expect(live()).toBe('v1');
    expect(releases()).toEqual(before);
  });

  it('--rollback goes back to the release before the live one', () => {
    expect(deploy(['--skip-build'], release().dir).status).toBe(0);
    expect(live()).toBe('v4');
    const r = deploy(['--rollback']);
    expect(r.status, r.out).toBe(0);
    expect(live()).toBe('v1');
  });

  it('is refused while the nightly backup runs', () => {
    writeFileSync(join(STATE, 'backup'), 'active\n');
    const r = deploy(['--skip-build'], release().dir);
    rmSync(join(STATE, 'backup'));
    expect(r.status).toBe(1);
    expect(r.out).toContain('REFUSED: the nightly backup');
    expect(live()).toBe('v1');
  });

  it('keeps 5 releases', () => {
    for (let i = 0; i < 5; i++) expect(deploy(['--skip-build'], release().dir).status).toBe(0);
    expect(releases().length).toBe(5);
    expect(live()).toBe(`v${n}`);
  }, 60_000);
});

describe('deploy/api.env.example', () => {
  it('lists every key the API reads', () => {
    const example = readFileSync(join(ROOT, 'deploy/api.env.example'), 'utf8');
    for (const key of ENV_KEYS) expect(example, key).toMatch(new RegExp(`^(# )?${key}=`, 'm'));
  });
});
