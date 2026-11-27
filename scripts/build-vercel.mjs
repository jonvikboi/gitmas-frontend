import { cpSync, copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dist = resolve(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const files = [
  ['landing.html', 'landing.html'],
  ['login.html', 'login.html'],
  ['dashboard.html', 'dashboard.html'],
  ['login.js', 'login.js'],
  ['workspace.js', 'workspace.js'],
];

for (const [srcRel, destRel] of files) {
  const src = resolve(root, srcRel);
  if (existsSync(src)) {
    copyFileSync(src, resolve(dist, destRel));
  }
}

const dirs = [
  ['landing-fonts', 'landing-fonts'],
  ['frontend/public/branding', 'branding'],
];

for (const [srcRel, destRel] of dirs) {
  const src = resolve(root, srcRel);
  if (existsSync(src)) {
    cpSync(src, resolve(dist, destRel), { recursive: true });
  }
}

console.log('Assembled frontend dist/ for deployment.');
