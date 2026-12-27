import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extDistDir = path.resolve(rootDir, 'packages/extension/dist');
const releaseDir = path.resolve(rootDir, 'release');

const REQUIRED_FILES = [
  'manifest.json',
  'background.js',
  'content.js',
  'page-bridge.js',
  'popup.html',
  'options.html',
  'offscreen.html',
  'live-pcm-worklet.js',
  'icons/icon16.png',
  'icons/icon48.png',
  'icons/icon128.png',
  'rules/edge_tts_headers.json',
  '_locales/zh_CN/messages.json',
  '_locales/en/messages.json',
];

const FORBIDDEN_PATTERNS = [
  /\/Users\/[a-zA-Z0-9._-]+\//,
  /C:\\\\Users\\\\[a-zA-Z0-9._-]+\\\\/i,
  /drive\.google\.com\/drive\/folders\/[0-9A-Za-z_-]{20,}/,
  /colab\.research\.google\.com\/drive\/[0-9A-Za-z_-]{20,}/,
  /AIza[0-9A-Za-z_-]{25,}/,
  /sk-proj-[0-9A-Za-z_-]{20,}/,
  /sk-ant-[0-9A-Za-z_-]{20,}/,
];

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

if (!fs.existsSync(extDistDir)) {
  console.error('❌ Extension dist directory missing. Run "pnpm build" first.');
  process.exit(1);
}

for (const rel of REQUIRED_FILES) {
  const full = path.join(extDistDir, rel);
  if (!fs.existsSync(full)) {
    console.error(`❌ Missing required extension artifact: ${rel}`);
    process.exit(1);
  }
}

const manifest = JSON.parse(fs.readFileSync(path.join(extDistDir, 'manifest.json'), 'utf8'));
const version = manifest.version || '0.1.0';

// Verify no overly broad mandatory host_permissions
if (Array.isArray(manifest.host_permissions) && manifest.host_permissions.includes('https://*/*')) {
  console.error('❌ Broad "https://*/*" should live in optional_host_permissions, not host_permissions.');
  process.exit(1);
}

// Privacy & secret leak scan across all text artifacts in dist/
const files = walkFiles(extDistDir);
let totalBytes = 0;
for (const file of files) {
  totalBytes += fs.statSync(file).size;
  if (/\.(js|html|json|css)$/i.test(file)) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pat of FORBIDDEN_PATTERNS) {
      if (pat.test(content)) {
        console.error(`❌ Privacy/secret pattern ${pat} detected in ${path.relative(rootDir, file)}`);
        process.exit(1);
      }
    }
  }
}

fs.mkdirSync(releaseDir, { recursive: true });
const zipName = `earsub-chrome-extension-v${version}.zip`;
const zipPath = path.join(releaseDir, zipName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

execFileSync('zip', ['-rq', zipPath, '.', '-x', '_metadata/*', '_metadata/**'], { cwd: extDistDir });
const zipSize = fs.statSync(zipPath).size;

console.log(`✅ Chrome Web Store package built and audited:`);
console.log(`   File       : release/${zipName}`);
console.log(`   Unpacked   : ${(totalBytes / 1024).toFixed(1)} KB (${files.length} files)`);
console.log(`   Zipped     : ${(zipSize / 1024).toFixed(1)} KB`);
console.log(`   Privacy    : 0 personal paths, 0 hardcoded keys, scoped host_permissions OK`);
