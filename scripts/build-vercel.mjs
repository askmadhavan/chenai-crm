// Builds the Vercel deployment with the Build Output API (https://vercel.com/docs/build-output-api):
//   .vercel/output/static            → the React app (served from Vercel's CDN)
//   .vercel/output/functions/api.func → the Express API bundled into one ESM file
// Everything under /api goes to the function; every other path falls back to index.html (client-side routing).
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '.vercel', 'output');
fs.rmSync(out, { recursive: true, force: true });

console.log('› Building client');
execSync('npx vite build --config client/vite.config.ts', { cwd: root, stdio: 'inherit' });
fs.cpSync(path.join(root, 'client', 'dist'), path.join(out, 'static'), { recursive: true });

console.log('› Bundling API function');
const fn = path.join(out, 'functions', 'api.func');
await build({
  entryPoints: [path.join(root, 'server', 'vercel.ts')],
  outfile: path.join(fn, 'index.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  // CommonJS dependencies (express, exceljs…) call require(); give the ESM bundle a real one.
  // __dirname lets pdfkit find its font metrics (copied next to the bundle below).
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __fu } from 'node:url'; import { dirname as __dn } from 'node:path'; const require = __cr(import.meta.url); const __filename = __fu(import.meta.url); const __dirname = __dn(__filename);" },
  logLevel: 'warning',
});
fs.cpSync(path.join(root, 'node_modules', 'pdfkit', 'js', 'data'), path.join(fn, 'data'), { recursive: true });
fs.writeFileSync(path.join(fn, '.vc-config.json'), JSON.stringify({
  runtime: 'nodejs24.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  maxDuration: 60,
}, null, 2));

fs.writeFileSync(path.join(out, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/api(?:/.*)?$', dest: '/api' },
    { handle: 'filesystem' },
    { src: '^/(.*)$', dest: '/index.html' },
  ],
}, null, 2));

const kb = (f) => Math.round(fs.statSync(f).size / 1024);
console.log(`✓ Vercel output ready: static + api.func (${kb(path.join(fn, 'index.mjs'))} KB)`);
