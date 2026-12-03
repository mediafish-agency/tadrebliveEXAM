// Copies Taiga UI's icon SVGs into apps/web/public/assets/taiga-ui/icons (Angular assets must live inside the web
// workspace; npm workspaces hoist @taiga-ui/icons to the repo root). Runs before every web build/serve.
// From ECMS Pro scripts/sync-taiga-icons.mjs (22554e87), paths changed.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(root, 'node_modules/@taiga-ui/icons/src');
const dest = resolve(root, 'apps/web/public/assets/taiga-ui/icons');
if (!existsSync(src)) throw new Error(`missing ${src}: run npm install`);
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log('taiga icons synced');
