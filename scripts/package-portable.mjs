import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extDistDir = path.resolve(rootDir, 'packages/extension/dist');
const coreDistDir = path.resolve(rootDir, 'packages/core/dist');
const releaseDir = path.resolve(rootDir, 'release');

if (!fs.existsSync(extDistDir)) {
  console.error('❌ Extension dist missing. Build @earsub/extension first.');
  process.exit(1);
}
if (!fs.existsSync(path.join(coreDistDir, 'tts/edge.js'))) {
  console.error('❌ Core dist missing. Build @earsub/core first.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(extDistDir, 'manifest.json'), 'utf8'));
const version = manifest.version || '0.1.2';

const stagingDir = path.join(releaseDir, `_portable_staging_v${version}`);
fs.rmSync(stagingDir, { recursive: true, force: true });
fs.mkdirSync(stagingDir, { recursive: true });

// 1. Copy Chrome extension dist (excluding Chrome's runtime-generated _metadata folder)
fs.cpSync(extDistDir, path.join(stagingDir, 'extension'), {
  recursive: true,
  filter: (src) => path.basename(src) !== '_metadata',
});

// 2. Copy minimal zero-dependency Edge TTS relay (Node.js 22+ native WebSocket, no node_modules needed)
const relayDir = path.join(stagingDir, 'relay');
fs.mkdirSync(path.join(relayDir, 'core/tts'), { recursive: true });
fs.mkdirSync(path.join(relayDir, 'core/utils'), { recursive: true });
fs.writeFileSync(path.join(relayDir, 'package.json'), '{\n  "type": "module"\n}\n', 'utf8');
fs.copyFileSync(
  path.join(coreDistDir, 'tts/edge.js'),
  path.join(relayDir, 'core/tts/edge.js'),
);
fs.copyFileSync(
  path.join(coreDistDir, 'utils/encoding.js'),
  path.join(relayDir, 'core/utils/encoding.js'),
);

const relayServerCode = `import http from 'node:http';
import { synthesizeWithEdgeTts } from './core/tts/edge.js';
import { bytesToBase64 } from './core/utils/encoding.js';

const PORT = Number(process.env.EARSUB_STUDIO_PORT || 3456);
const HOST = process.env.EARSUB_STUDIO_HOST || '127.0.0.1';

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2_000_000) reject(new Error('Request body too large'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', \`http://127.0.0.1:\${PORT}\`);
  try {
    if (req.method === 'GET' && (urlObj.pathname === '/' || urlObj.pathname === '/api/status')) {
      sendJson(res, 200, { ok: true, service: 'EarSub Edge TTS Relay', port: PORT });
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/api/tts/edge') {
      const body = await readJsonBody(req);
      const text = String(body.text || '').trim();
      const voice = String(body.voice || 'zh-CN-XiaoxiaoNeural').trim() || 'zh-CN-XiaoxiaoNeural';
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'Missing text for Edge TTS.' });
        return;
      }
      const audio = await synthesizeWithEdgeTts({ text, voice });
      sendJson(res, 200, {
        ok: true,
        audioBase64: bytesToBase64(audio.audioBytes),
        mimeType: audio.mimeType,
        provider: audio.provider,
        voice,
        latencyMs: audio.latencyMs,
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(\`\\n🎧 EarSub Edge TTS 本地语音中转已启动: http://\${HOST}:\${PORT}\`);
  console.log('   现在可以直接在 Chrome 的 EarSub 扩展中切换微软 Edge 全部音色（晓晓 / 云希 / 云健等）。');
  console.log('   保持本窗口开启即可；按 Ctrl+C 停止。\\n');
});
`;
fs.writeFileSync(path.join(relayDir, 'edge-tts-relay.mjs'), relayServerCode, 'utf8');

// 3. Double-click launchers for macOS and Windows
const macLauncher = `#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "❌ 未检测到 Node.js，请先安装 Node.js 22 或更高版本：https://nodejs.org/"
  read -p "按回车键退出..."
  exit 1
fi
node ./relay/edge-tts-relay.mjs
`;
const macLauncherPath = path.join(stagingDir, 'start-edge-tts-mac.command');
fs.writeFileSync(macLauncherPath, macLauncher, { mode: 0o755 });

const winLauncher = `@echo off\r
chcp 65001 >nul\r
cd /d "%~dp0"\r
where node >nul 2>nul\r
if %errorlevel% neq 0 (\r
  echo 未检测到 Node.js，请先安装 Node.js 22 或更高版本：https://nodejs.org/\r
  pause\r
  exit /b 1\r
)\r
node .\\relay\\edge-tts-relay.mjs\r
pause\r
`;
fs.writeFileSync(path.join(stagingDir, 'start-edge-tts-win.bat'), winLauncher, 'utf8');

// 4. Plain-language installation guide
const readmeTxt = `EarSub (耳译) v${version} 便携安装包 — 安装说明
==================================================

一、安装 Chrome 浏览器扩展（必做）
--------------------------------------------------
1. 将本压缩包完整解压到任意固定文件夹（注意：解压后请勿删除该文件夹）。
2. 在 Chrome 浏览器地址栏输入：chrome://extensions/ 并回车。
3. 打开右上角的「开发者模式」。
4. 点击左上角「加载已解压的扩展程序」，选择本目录下的 extension 文件夹。

二、设置翻译引擎（免费即可使用）
--------------------------------------------------
1. 点击浏览器右上角 EarSub 图标 →「打开完整设置」。
2. 第 1 节「翻译引擎」支持：
   - 免费机翻（自动切换）：自动在 Chrome 本地离线翻译 / 新版微软 Edge / Google / MyMemory 间切换；
   - Chrome 本地离线翻译：桌面版 Chrome 138+ 可一键「下载 / 预热语言包」，之后纯离线零 429；
   - 自带大模型 API：填入 DeepSeek / 通义千问 / OpenAI / Gemini / Claude 任意 Key。
3. 第 3 节确认「目标配音语言」为 简体中文。

三、启用微软 Edge 全部免费神经音色（可选，推荐）
--------------------------------------------------
由于 Chrome 浏览器安全限制，直连微软 Edge 语音 WebSocket 会被拦截并降级为系统语音。
如需在 Chrome 中自由切换「晓晓 / 云希 / 云健 / 晓伊 / 云扬」等微软 Edge 神经音色：
- 前提：本机已安装 Node.js 22+（https://nodejs.org/），无需安装任何依赖包。
- macOS：双击 start-edge-tts-mac.command（或在终端运行 node ./relay/edge-tts-relay.mjs）。
  （若 macOS 提示无法验证开发者，右键点该文件 → 打开，或直接用终端运行上述命令）
- Windows：双击 start-edge-tts-win.bat。
启动后保持窗口运行，扩展会自动连接 http://127.0.0.1:3456 合成微软 Edge 神经语音。
`;
fs.writeFileSync(path.join(stagingDir, 'README.txt'), readmeTxt, 'utf8');

// 5. Zip cleanly
const zipName = `earsub-portable-v${version}.zip`;
const zipPath = path.join(releaseDir, zipName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

execFileSync('zip', ['-rq', zipPath, '.'], { cwd: stagingDir });
fs.rmSync(stagingDir, { recursive: true, force: true });

const zipSize = fs.statSync(zipPath).size;
console.log(`✅ Portable installer bundle created:`);
console.log(`   File   : release/${zipName}`);
console.log(`   Size   : ${(zipSize / 1024).toFixed(1)} KB`);
