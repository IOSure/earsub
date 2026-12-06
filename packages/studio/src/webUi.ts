import type { StudioEnvironment } from './env.js';

export function renderStudioHtml(env: StudioEnvironment, port: number): string {
  const lanHint = env.lanUrls[0] || `http://127.0.0.1:${port}`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>EarSub Studio — 离线听写配音 & iPad 同步</title>
  <style>
    :root {
      --bg: #f6f5f1;
      --card: #ffffff;
      --subtle: #efede7;
      --border: #e5e2d9;
      --ink: #17191c;
      --muted: #5b626d;
      --teal: #0f766e;
      --teal-hover: #115e59;
      --teal-soft: #ecfdf5;
      --teal-border: #99f6e4;
      --amber-bg: #fffbeb;
      --amber-ink: #b45309;
      --err-bg: #fef2f2;
      --err-ink: #b91c1c;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Noto Sans SC', sans-serif;
      font-size: 14px;
      line-height: 1.55;
    }
    .topbar {
      position: sticky; top: 0; z-index: 10;
      background: rgba(246, 245, 241, 0.9);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
    }
    .topbar-inner {
      max-width: 920px; margin: 0 auto; padding: 14px 20px;
      display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand h1 { margin: 0; font-size: 18px; letter-spacing: -0.02em; }
    .brand span { color: var(--teal); font-weight: 600; font-size: 13px; margin-left: 6px; }
    .pill-row { display: flex; flex-wrap: wrap; gap: 6px; }
    .pill {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 550;
      border: 1px solid var(--border); background: var(--card); color: var(--muted);
    }
    .pill.ok { background: var(--teal-soft); color: var(--teal); border-color: var(--teal-border); }
    .pill.warn { background: var(--amber-bg); color: var(--amber-ink); border-color: #fde68a; }
    .shell { max-width: 920px; margin: 0 auto; padding: 20px 20px 60px; display: flex; flex-direction: column; gap: 18px; }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 16px;
      padding: 20px 22px; box-shadow: 0 2px 12px rgba(23, 25, 28, 0.03);
    }
    .card h2 { margin: 0 0 4px; font-size: 16px; }
    .sub { margin: 0 0 14px; font-size: 13px; color: var(--muted); }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
    .input, .select {
      width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
      background: #fbfaf7; color: var(--ink); font-size: 13.5px; font-family: inherit;
    }
    .input:focus, .select:focus { outline: none; border-color: var(--teal); background: #fff; box-shadow: 0 0 0 3px rgba(15, 118, 110, 0.14); }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
    .btn {
      appearance: none; border: 1px solid transparent; border-radius: 10px; padding: 9px 16px;
      font-size: 13.5px; font-weight: 600; cursor: pointer; font-family: inherit;
      display: inline-flex; align-items: center; justify-content: center; gap: 6px; text-decoration: none;
    }
    .btn-primary { background: var(--teal); color: #fff; }
    .btn-primary:hover { background: var(--teal-hover); }
    .btn-secondary { background: #fff; border-color: #d2cec2; color: var(--ink); }
    .btn-secondary:hover { background: var(--subtle); }
    .btn-sm { padding: 5px 10px; font-size: 12px; border-radius: 8px; }
    .check-chip {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 11px;
      border-radius: 10px; border: 1px solid var(--border); background: #fbfaf7;
      font-size: 12.5px; cursor: pointer; user-select: none;
    }
    .check-chip input { accent-color: var(--teal); }
    .job-card {
      border: 1px solid var(--border); border-radius: 14px; padding: 16px; background: #fcfbf9;
      display: flex; flex-direction: column; gap: 10px;
    }
    .job-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
    .job-title { font-weight: 650; font-size: 14.5px; word-break: break-word; }
    .progress-track { width: 100%; height: 7px; border-radius: 999px; background: var(--subtle); overflow: hidden; }
    .progress-fill { height: 100%; background: var(--teal); transition: width 0.3s ease; }
    .progress-fill.err { background: #dc2626; }
    .media-box { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; }
    video { width: 100%; max-height: 440px; border-radius: 10px; background: #000; }
    video::cue {
      font-size: 1.45rem;
      line-height: 1.45;
      font-weight: 600;
      color: #ffffff;
      background-color: rgba(14, 16, 20, 0.82);
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
    }
    audio { width: 100%; }
    .cost-strip {
      display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center;
      padding: 9px 12px; border-radius: 10px; background: var(--subtle);
      border: 1px solid var(--border); font-size: 12px; color: var(--ink);
      font-variant-numeric: tabular-nums;
    }
    .cost-strip strong { color: var(--teal); }
    .logs {
      background: #14171c; color: #cbd5e1; border-radius: 10px; padding: 10px 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px;
      max-height: 170px; overflow-y: auto; white-space: pre-wrap; word-break: break-word;
    }
    .lan-banner {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      background: var(--teal-soft); border: 1px solid var(--teal-border); border-radius: 12px;
      padding: 10px 14px; font-size: 13px; color: #115e59;
    }
    @media (max-width: 640px) {
      .grid-2, .grid-3 { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <h1>EarSub Studio <span>离线听写配音 & iPad 同步</span></h1>
      </div>
      <div class="pill-row" id="env-pills"></div>
    </div>
  </header>

  <main class="shell">
    <div class="lan-banner">
      <div>
        <strong>iPad 同一 Wi-Fi 直连地址：</strong>
        <span class="mono">${lanHint}</span>
        （也可直接在 iPad Infuse Pro 挂载 Google Drive 远程原画看大字幕）
      </div>
      <a class="btn btn-primary btn-sm" href="${process.env.EARSUB_COLAB_NOTEBOOK_URL || 'https://colab.research.google.com/'}" target="_blank" rel="noreferrer">
        ☁️ 打开 Google Colab 云端工作台 ↗
      </a>
    </div>

    <section class="card">
      <h2>新建配音导出任务（带字幕 / 无字幕均可同步 iPad）</h2>
      <p class="sub">「是否需要语音听写」和「发给 iPad / 网盘」完全独立：带字幕视频默认直接复用原字幕秒翻导出，无字幕或原字幕不准时也可随时切换语音听写。</p>

      <div style="display:flex; flex-direction:column; gap:12px;">
        <div class="row">
          <input id="video-url" class="input mono" style="flex:1; min-width:240px;" placeholder="https://x.com/.../status/... 或 https://www.youtube.com/watch?v=..." />
          <button id="submit-btn" class="btn btn-primary" type="button">开始生成并同步</button>
        </div>

        <div class="grid-3">
          <div>
            <label style="font-size:12px; font-weight:600; display:block; margin-bottom:4px;">1. 字幕获取方式（与网盘独立）</label>
            <select id="subtitle-strategy" class="select">
              <option value="auto">智能优先：有原字幕直接用，无字幕自动听写</option>
              <option value="force-asr">强制语音听写：忽略原字幕全程 ASR</option>
            </select>
          </div>
          <div>
            <label style="font-size:12px; font-weight:600; display:block; margin-bottom:4px;">2. 语音听写引擎（无字幕时生效）</label>
            <select id="asr-mode" class="select">
              <option value="local-whisper">本机免费 Whisper（M 芯片 GPU · ¥0）</option>
              <option value="openai">OpenAI 云端听写（复用 OpenAI Key）</option>
              <option value="volcengine">火山引擎 · 豆包极速识别（Flash ASR）</option>
            </select>
          </div>
          <div>
            <label style="font-size:12px; font-weight:600; display:block; margin-bottom:4px;">3. 配音方式（不克隆 / 原声克隆统一选）</label>
            <select id="voice-mode" class="select">
              <option value="default">跟随插件默认配音</option>
              <option value="tts:volcengine">火山引擎 · 豆包语音 3.0 / 2.0（极速高拟真 · 推荐）</option>
              <option value="tts:gemini">Google Gemini 原生语音（消耗 Ultra 额度 · 极速）</option>
              <option value="tts:openai">ChatGPT / OpenAI 语音（极速）</option>
              <option value="tts:free">免费语音（Edge / 系统语音 · ¥0）</option>
              <option value="clone:local-mlx">声音克隆 · 本机免费 MLX（Qwen3-TTS · ¥0 但较慢）</option>
              <option value="clone:volcengine">声音克隆 · 火山豆包云端（极速 · 需 S_ 槽位）</option>
            </select>
          </div>
        </div>

        <div>
          <label style="font-size:12px; font-weight:600; display:block; margin-bottom:6px;">4. 执行引擎、输出格式与网盘同步目标（会自动记住你的勾选）</label>
          <div class="row" style="gap:8px;">
            <label class="check-chip" style="border-color:var(--teal-border); background:var(--teal-soft); color:#115e59; font-weight:600;"><input type="checkbox" id="opt-colab" /> ☁️ 交给 Google Colab 云端执行（自动最省算力 + 3秒直传 Drive + 秒关机）</label>
            <label class="check-chip"><input type="checkbox" id="opt-gdrive" checked /> 同步到 Google Drive（Infuse 远程直看）</label>
            <label class="check-chip"><input type="checkbox" id="opt-icloud" /> 同步到 iCloud Drive</label>
            <label class="check-chip"><input type="checkbox" id="opt-mp4" checked /> 生成 MP4 视频（含内嵌软字幕）</label>
            <label class="check-chip"><input type="checkbox" id="opt-mp3" /> 生成 MP3 纯音频（CarPlay / 跑步听）</label>
            <label class="check-chip"><input type="checkbox" id="opt-burn-subs" /> 硬压大号中文字幕进画面（仅 Google Drive App 原生预览需要）</label>
          </div>
        </div>

        <div id="sync-status-hint" style="font-size:12px; color:var(--muted);"></div>
      </div>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between; margin-bottom:12px;">
        <div>
          <h2 style="margin:0;">配音任务与 iPad 播客库</h2>
          <p class="sub" style="margin:2px 0 0;">合成完成后自动同步至所选云盘，也可直接在下方播放或下载。</p>
        </div>
        <button id="refresh-btn" class="btn btn-secondary btn-sm" type="button">刷新列表</button>
      </div>
      <div id="jobs-list" style="display:flex; flex-direction:column; gap:12px;"></div>
    </section>
  </main>

  <script>
    const STAGE_LABELS = {
      queued: '排队中',
      downloading: '1/6 正在下载视频...',
      transcribing: '2/6 正在提取字幕 / 语音听写...',
      translating: '3/6 正在整片口语化翻译...',
      cloning: '3.5/6 正在提取博主原声准备声音克隆...',
      synthesizing: '4/6 正在合成中文配音...',
      mixing: '5/6 正在精准混音 & 封装 MP4/MP3...',
      syncing: '6/6 正在同步到 iCloud / Google Drive...',
      done: '已完成',
      error: '出错了'
    };

    function esc(s) {
      return String(s || '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }

    async function loadStatus() {
      const res = await fetch('/api/status');
      const data = await res.json();
      const env = data.env;
      const pills = [
        { ok: Boolean(env.colabCli && env.colabCli.available), text: env.colabCli && env.colabCli.available ? (env.colabCli.rcloneDriveReady ? 'Colab 云端 + 3秒直传 Drive ✓' : 'Colab 云端 ✓') : 'Colab CLI 未配置' },
        { ok: Boolean(env.ytDlpPath), text: env.ytDlpPath ? 'yt-dlp ✓' : '缺少 yt-dlp' },
        { ok: Boolean(env.ffmpegPath), text: env.ffmpegPath ? 'ffmpeg ✓' : '缺少 ffmpeg' },
        { ok: env.localWhisper.available, text: env.localWhisper.available ? '本机 Whisper (' + env.chipInfo + ') ✓' : '本机 Whisper 未装' },
        { ok: env.localVoiceClone && env.localVoiceClone.available, text: env.localVoiceClone && env.localVoiceClone.available ? '本机 MLX 声音克隆 ✓' : '本机克隆需 Apple Silicon' },
        { ok: env.icloud.available, text: env.icloud.available ? 'iCloud Drive ✓' : 'iCloud 未检测到' },
        { ok: env.gdrive.available, text: env.gdrive.available ? 'Google Drive ✓' : 'Google Drive 未连接' }
      ];
      document.getElementById('env-pills').innerHTML = pills
        .map((p) => '<span class="pill ' + (p.ok ? 'ok' : 'warn') + '">' + esc(p.text) + '</span>')
        .join('');

      const s = data.settings;
      const savedPrefs = (() => {
        try { return JSON.parse(localStorage.getItem('earsub_studio_prefs_v3') || '{}'); } catch { return {}; }
      })();
      if (s && s.asr && s.asr.mode && !window.__asrTouched) {
        document.getElementById('asr-mode').value = savedPrefs.asrMode || s.asr.mode;
      }
      if (!window.__voiceModeTouched) {
        const defaultVoiceMode =
          savedPrefs.voiceMode ||
          (s && s.voiceClone && s.voiceClone.enabled
            ? 'clone:' + (s.voiceClone.provider || 'local-mlx')
            : 'tts:' + ((s && s.ttsMode) || 'free'));
        document.getElementById('voice-mode').value = defaultVoiceMode;
      }
      if (!window.__optsInitialized && s && s.studio) {
        window.__optsInitialized = true;
        const colabEl = document.getElementById('opt-colab');
        const colabDefault = Boolean(env.colabCli && env.colabCli.available && (s.studio.useColabCloud !== false));
        colabEl.checked = typeof savedPrefs.useColabCloud === 'boolean' ? savedPrefs.useColabCloud : colabDefault;
        if (!env.colabCli || !env.colabCli.available) {
          colabEl.checked = false;
          colabEl.disabled = true;
        }
        document.getElementById('opt-icloud').checked =
          typeof savedPrefs.syncIcloud === 'boolean' ? savedPrefs.syncIcloud : Boolean(s.studio.syncIcloud);
        document.getElementById('opt-gdrive').checked =
          typeof savedPrefs.syncGdrive === 'boolean' ? savedPrefs.syncGdrive : Boolean(s.studio.syncGdrive);
        document.getElementById('opt-mp4').checked =
          typeof savedPrefs.outputMp4 === 'boolean' ? savedPrefs.outputMp4 : Boolean(s.studio.outputMp4);
        document.getElementById('opt-mp3').checked =
          typeof savedPrefs.outputMp3 === 'boolean' ? savedPrefs.outputMp3 : Boolean(s.studio.outputMp3);
        document.getElementById('opt-burn-subs').checked =
          typeof savedPrefs.burnSubtitles === 'boolean' ? savedPrefs.burnSubtitles : Boolean(s.studio.burnSubtitles);
      }
      const transDesc = s.translatorMode === 'openai' ? ('大模型 ' + s.llm.model + (s.llm.apiKey ? ' ✓' : ' (未填 Key)')) : '免费机翻';
      const ttsDesc =
        s.ttsMode === 'volcengine'
          ? (s.volcengine.resourceId === 'doubao-seed-tts-3.0' || String(s.volcengine.voiceType || '').includes('_v3_uranus_bigtts')
              ? '豆包语音 3.0'
              : s.volcengine.resourceId === 'seed-tts-2.0'
                ? '豆包语音 2.0'
                : '豆包语音 ' + s.volcengine.apiVersion.toUpperCase())
          : s.ttsMode === 'openai'
            ? ('ChatGPT TTS (' + (s.openaiTts && s.openaiTts.model ? s.openaiTts.model : 'gpt-audio-mini') + ')')
            : s.ttsMode === 'gemini'
              ? ('Gemini TTS (' + (s.geminiTts && s.geminiTts.model ? s.geminiTts.model : 'gemini-3.8-flash-lite-tts') + ')')
              : '免费语音';
      const defaultOpt = document.querySelector('#voice-mode option[value="default"]');
      if (defaultOpt) defaultOpt.textContent = '跟随插件默认配音（当前：' + ttsDesc + '）';
      document.getElementById('sync-status-hint').textContent =
        '插件设置保存的是各平台 API Key 与默认音色（当前翻译 = ' + transDesc + ' · 默认配音 = ' + ttsDesc + '）；每次在控制台都可自由切换上方「3. 配音方式」。';
    }

    async function loadJobs() {
      const res = await fetch('/api/jobs');
      const jobs = await res.json();
      latestJobsMap = {};
      jobs.forEach((j) => { latestJobsMap[j.id] = j; });
      const container = document.getElementById('jobs-list');
      if (!jobs.length) {
        container.innerHTML = '<div style="color:var(--muted); text-align:center; padding:24px 0;">暂无任务。粘贴一个视频链接，或去 Twitter / YouTube 点击悬浮胶囊里的「离线配音 / 发给 iPad」吧！</div>';
        return;
      }

      // Refresh live heartbeat display when any job is actively running, otherwise skip DOM rebuild if unchanged
      const hasRunning = jobs.some((j) => j.stage !== 'done' && j.stage !== 'error');
      const sig = JSON.stringify(jobs.map((j) => [j.id, j.stage, j.progress, j.logs.length, j.error])) + (hasRunning ? ':' + Math.floor(Date.now() / 2000) : '');
      if (window.__lastJobsSig === sig) return;
      window.__lastJobsSig = sig;

      container.innerHTML = jobs.map((job) => {
        const isDone = job.stage === 'done';
        const isErr = job.stage === 'error';
        const isRunning = !isDone && !isErr;
        const agoSec = job.updatedAt ? Math.max(0, Math.round((Date.now() - new Date(job.updatedAt).getTime()) / 1000)) : 0;
        const heartbeatText = isRunning
          ? (agoSec < 60 ? ' · 最后活跃 ' + agoSec + 's 前' : ' · 最后活跃 ' + Math.floor(agoSec / 60) + '分' + (agoSec % 60) + '秒前')
          : '';
        const stageText = STAGE_LABELS[job.stage] || job.stage;
        const out = job.output || {};
        const mp4Url = out.mp4File ? '/api/files/' + encodeURIComponent(job.id) + '/' + encodeURIComponent(out.mp4File) : '';
        const mp3Url = out.mp3File ? '/api/files/' + encodeURIComponent(job.id) + '/' + encodeURIComponent(out.mp3File) : '';
        const srtUrl = out.srtFile ? '/api/files/' + encodeURIComponent(job.id) + '/' + encodeURIComponent(out.srtFile) : '';

        let cloudHtml = '';
        if (out.cloudSync) {
          const badges = [];
          if (out.cloudSync.icloudPaths && out.cloudSync.icloudPaths.length) {
            badges.push('<span class="pill ok">✓ 已同步 iCloud Drive/EarSub（打开 iPad「文件」App 可播）</span>');
          }
          if (out.cloudSync.gdriveFolderUrl) {
            badges.push('<a class="pill ok" style="text-decoration:none;" target="_blank" href="' + esc(out.cloudSync.gdriveFolderUrl) + '">✓ 已上传 Google Drive/EarSub ↗</a>');
          } else if (out.cloudSync.gdriveFiles && out.cloudSync.gdriveFiles.length) {
            badges.push('<span class="pill ok">✓ 已同步 Google Drive/EarSub</span>');
          }
          if (out.cloudSync.warnings && out.cloudSync.warnings.length) {
            badges.push('<span class="pill warn">提示: ' + esc(out.cloudSync.warnings.join(' ; ')) + '</span>');
          }
          if (badges.length) {
            cloudHtml = '<div class="pill-row">' + badges.join('') + '</div>';
          }
        }

        const skipNotes = [];
        if (out.clonedSpeakerId) skipNotes.push('已复刻原博主音色 (' + out.clonedSpeakerId + ')');
        if (out.skippedTranslateCount) skipNotes.push(out.skippedTranslateCount + ' 句翻译已容错跳过');
        if (out.skippedTtsCount) skipNotes.push(out.skippedTtsCount + ' 句配音已容错跳过');
        const skipHtml = skipNotes.length
          ? '<div class="pill-row"><span class="pill ok">' + esc(skipNotes.join(' · ')) + '</span></div>'
          : '';

        let diagHtml = '';
        if (isErr && job.diagnostic) {
          const d = job.diagnostic;
          diagHtml =
            '<div style="background:var(--err-bg); border:1px solid #fecaca; color:var(--err-ink); padding:12px 14px; border-radius:10px; font-size:13px; display:flex; flex-direction:column; gap:6px;">' +
              '<div style="font-weight:700;">' + esc(d.titleZh) + '</div>' +
              '<div style="color:#7f1d1d;">' + esc(d.actionZh) + '</div>' +
              '<div class="row" style="margin-top:4px;">' +
                '<button class="btn btn-primary btn-sm" onclick="resumeJob(\\'' + esc(job.id) + '\\')">原引擎断点继续</button>' +
                '<button class="btn btn-secondary btn-sm" onclick="resumeJobWithVoice(\\'' + esc(job.id) + '\\', \\'volcengine\\')">改用豆包极速继续</button>' +
                '<button class="btn btn-secondary btn-sm" onclick="resumeJobWithVoice(\\'' + esc(job.id) + '\\', \\'gemini\\')">改用 Gemini 继续</button>' +
                '<button class="btn btn-secondary btn-sm" onclick="copyDiag(\\'' + esc(job.id) + '\\')">复制脱敏诊断</button>' +
              '</div>' +
              '<details style="margin-top:4px; font-size:11.5px; color:#991b1b;">' +
                '<summary style="cursor:pointer;">查看技术详情</summary>' +
                '<div class="mono" style="margin-top:4px; word-break:break-all;">' + esc(d.rawSanitized) + '</div>' +
              '</details>' +
            '</div>';
        } else if (job.error) {
          diagHtml =
            '<div style="background:var(--amber-bg); border:1px solid #fde68a; color:var(--amber-ink); padding:10px 12px; border-radius:10px; font-size:12.5px;">' +
              esc(job.error) +
              '<div class="row" style="margin-top:8px;">' +
                '<button class="btn btn-primary btn-sm" onclick="resumeJob(\\'' + esc(job.id) + '\\')">原引擎断点继续</button>' +
                '<button class="btn btn-secondary btn-sm" onclick="resumeJobWithVoice(\\'' + esc(job.id) + '\\', \\'volcengine\\')">改用豆包极速继续（复用已翻译文）</button>' +
                '<button class="btn btn-secondary btn-sm" onclick="resumeJobWithVoice(\\'' + esc(job.id) + '\\', \\'gemini\\')">改用 Gemini 继续</button>' +
              '</div>' +
            '</div>';
        }

        let costHtml = '';
        if (isDone && out.usage && out.cost) {
          const u = out.usage;
          const c = out.cost;
          const asrLabel =
            u.asrProvider === 'soft-subtitles' || u.asrMinutes <= 0
              ? '听写：原字幕 ¥0'
              : u.asrProvider === 'local-whisper'
                ? '听写：本机 Whisper (' + u.asrMinutes + ' 分钟 · ¥0)'
                : '听写：' + u.asrProvider + ' (' + u.asrMinutes + ' 分钟 · 约 ¥' + c.asrCostCny.toFixed(2) + ')';
          const llmLabel =
            u.translatorMode === 'free'
              ? '翻译：免费机翻 ¥0'
              : '翻译：' + (u.llmInputTokens + u.llmOutputTokens).toLocaleString() + ' tokens (约 ¥' + c.llmCostCny.toFixed(3) + ')';
          const ttsLabel =
            u.cloneProvider === 'local-mlx'
              ? '配音：本机 MLX 克隆 (' + u.ttsChars.toLocaleString() + ' 字 · ¥0)'
              : u.ttsMode === 'free'
                ? '配音：免费语音 (' + u.ttsChars.toLocaleString() + ' 字 · ¥0)'
                : '配音：' + u.ttsMode + ' · ' + u.ttsChars.toLocaleString() + ' 字符 (约 ¥' + c.ttsCostCny.toFixed(2) + ')';
          const clonePart = c.cloneNoteZh ? '<div style="width:100%; color:var(--muted); font-size:11.5px;">' + esc(c.cloneNoteZh) + '</div>' : '';
          costHtml =
            '<div class="cost-strip">' +
              '<span>' + esc(asrLabel) + '</span>' +
              '<span>· ' + esc(llmLabel) + '</span>' +
              '<span>· ' + esc(ttsLabel) + '</span>' +
              '<strong>参考合计：约 ¥' + c.totalCostCny.toFixed(2) + ' ($' + c.totalCostUsd.toFixed(3) + ')</strong>' +
              clonePart +
            '</div>';
        }

        const vttTrackHtml = srtUrl && !job.burnSubtitles
          ? '<track kind="subtitles" srclang="zh" label="中文" src="' + srtUrl + '?format=vtt" default />'
          : '';
        const mediaHtml = isDone ? (
          '<div class="media-box">' +
            (mp4Url ? '<video controls playsinline preload="metadata" crossorigin="anonymous" src="' + mp4Url + '">' + vttTrackHtml + '</video>' : '') +
            (mp3Url ? '<audio controls preload="metadata" src="' + mp3Url + '"></audio>' : '') +
            '<div class="row">' +
              (mp4Url ? '<a class="btn btn-primary btn-sm" download href="' + mp4Url + '">下载中文配音 MP4</a>' : '') +
              (mp3Url ? '<a class="btn btn-secondary btn-sm" download href="' + mp3Url + '">下载纯音频 MP3</a>' : '') +
              (srtUrl ? '<a class="btn btn-secondary btn-sm" download href="' + srtUrl + '">下载中文字幕 SRT</a>' : '') +
              ((mp4Url || mp3Url) ? '<button class="btn btn-secondary btn-sm" onclick="resyncJob(\\'' + esc(job.id) + '\\', this)">重新同步云盘</button>' : '') +
              '<button class="btn btn-secondary btn-sm" onclick="deleteJob(\\'' + esc(job.id) + '\\')">删除记录</button>' +
            '</div>' +
          '</div>'
        ) : (
          '<div class="row" style="justify-content:flex-end;">' +
            (isRunning ? '<button class="btn btn-secondary btn-sm" onclick="cancelJob(\\'' + esc(job.id) + '\\')">暂停 / 停止任务</button>' : '') +
            '<button class="btn btn-secondary btn-sm" onclick="deleteJob(\\'' + esc(job.id) + '\\')">删除</button>' +
          '</div>'
        );

        const voiceTag = job.cloneOriginalVoice
          ? (job.cloneProvider === 'volcengine' ? '克隆:豆包云端' : (job.useColabCloud ? '克隆:Colab GPU Qwen3' : '克隆:本机MLX'))
          : (job.ttsMode ? '配音:' + job.ttsMode : '配音:插件默认');
        const execTag = job.useColabCloud ? '☁️ Colab 云端 · ' : '';

        return (
          '<div class="job-card">' +
            '<div class="job-head">' +
              '<div>' +
                '<div class="job-title">' + esc(job.title) + '</div>' +
                '<div class="mono" style="color:var(--muted); font-size:11.5px;">' + execTag + esc(job.url) + ' · ' + esc(voiceTag) + ' · ASR:' + esc(job.asrMode) + (out.subtitleSource ? ' · ' + esc(out.subtitleSource) : '') + '</div>' +
              '</div>' +
              '<span class="pill ' + (isDone ? 'ok' : isErr ? 'warn' : '') + '">' + esc(stageText) + ' (' + job.progress + '%)' + esc(heartbeatText) + '</span>' +
            '</div>' +
            '<div class="progress-track"><div class="progress-fill ' + (isErr ? 'err' : '') + '" style="width:' + job.progress + '%"></div></div>' +
            diagHtml +
            skipHtml +
            costHtml +
            cloudHtml +
            mediaHtml +
            '<details' + (!isDone ? ' open' : '') + '>' +
              '<summary style="cursor:pointer; font-size:12px; color:var(--muted);">实时处理日志（最新在顶部 · 共 ' + job.logs.length + ' 条）</summary>' +
              '<div class="logs">' + esc(job.logs.slice().reverse().join('\\n')) + '</div>' +
            '</details>' +
          '</div>'
        );
      }).join('');
    }

    let latestJobsMap = {};
    async function deleteJob(id) {
      await fetch('/api/jobs/' + encodeURIComponent(id), { method: 'DELETE' });
      window.__lastJobsSig = '';
      loadJobs();
    }
    window.deleteJob = deleteJob;

    async function cancelJob(id) {
      const res = await fetch('/api/jobs/' + encodeURIComponent(id) + '/cancel', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) return alert(data.error || '暂停失败');
      window.__lastJobsSig = '';
      loadJobs();
    }
    window.cancelJob = cancelJob;

    async function resumeJob(id) {
      const res = await fetch('/api/jobs/' + encodeURIComponent(id) + '/resume', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) return alert(data.error || '继续运行失败');
      window.__lastJobsSig = '';
      loadJobs();
    }
    window.resumeJob = resumeJob;

    async function resumeJobWithVoice(id, ttsMode) {
      const res = await fetch('/api/jobs/' + encodeURIComponent(id) + '/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttsMode, cloneOriginalVoice: false })
      });
      const data = await res.json();
      if (!res.ok) return alert(data.error || '切换配音继续失败');
      window.__lastJobsSig = '';
      loadJobs();
    }
    window.resumeJobWithVoice = resumeJobWithVoice;

    async function resyncJob(id, btn) {
      if (btn) { btn.disabled = true; btn.textContent = '同步中...'; }
      try {
        const res = await fetch('/api/jobs/' + encodeURIComponent(id) + '/sync', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '同步失败');
        window.__lastJobsSig = '';
        await loadJobs();
      } catch (err) {
        alert(err.message);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '重新同步云盘'; }
      }
    }
    window.resyncJob = resyncJob;

    async function copyDiag(id) {
      const job = latestJobsMap[id];
      if (!job) return;
      const text = [
        'EarSub Studio Diagnostic Report',
        'Stage: ' + job.stage + ' (' + job.progress + '%)',
        'ASR: ' + job.asrMode,
        'Category: ' + (job.diagnostic ? job.diagnostic.category : 'unknown'),
        'Error: ' + (job.diagnostic ? job.diagnostic.rawSanitized : job.error),
        'Recent logs:',
        ...(job.logs || []).slice(-10)
      ].join('\\n');
      try {
        await navigator.clipboard.writeText(text);
        alert('已复制脱敏诊断信息（不含任何 API Key）');
      } catch {
        prompt('请手动复制以下诊断信息：', text);
      }
    }
    window.copyDiag = copyDiag;

    function saveStudioPrefs() {
      try {
        localStorage.setItem('earsub_studio_prefs_v3', JSON.stringify({
          asrMode: document.getElementById('asr-mode').value,
          voiceMode: document.getElementById('voice-mode').value,
          useColabCloud: document.getElementById('opt-colab').checked,
          burnSubtitles: document.getElementById('opt-burn-subs').checked,
          syncIcloud: document.getElementById('opt-icloud').checked,
          syncGdrive: document.getElementById('opt-gdrive').checked,
          outputMp4: document.getElementById('opt-mp4').checked,
          outputMp3: document.getElementById('opt-mp3').checked
        }));
      } catch {}
    }
    ['asr-mode', 'voice-mode', 'opt-colab', 'opt-burn-subs', 'opt-icloud', 'opt-gdrive', 'opt-mp4', 'opt-mp3'].forEach((id) => {
      document.getElementById(id).addEventListener('change', () => {
        if (id === 'asr-mode') window.__asrTouched = true;
        if (id === 'voice-mode') window.__voiceModeTouched = true;
        saveStudioPrefs();
      });
    });

    document.getElementById('submit-btn').addEventListener('click', async () => {
      const url = document.getElementById('video-url').value.trim();
      if (!url) return alert('请先粘贴视频链接');
      const btn = document.getElementById('submit-btn');
      btn.disabled = true;
      try {
        const vm = document.getElementById('voice-mode').value;
        const payload = {
          url,
          useColabCloud: document.getElementById('opt-colab').checked,
          asrMode: document.getElementById('asr-mode').value,
          forceAsr: document.getElementById('subtitle-strategy').value === 'force-asr',
          cloneOriginalVoice: vm.startsWith('clone:'),
          burnSubtitles: document.getElementById('opt-burn-subs').checked,
          syncIcloud: document.getElementById('opt-icloud').checked,
          syncGdrive: document.getElementById('opt-gdrive').checked,
          outputMp4: document.getElementById('opt-mp4').checked,
          outputMp3: document.getElementById('opt-mp3').checked,
          embedSubtitles: true
        };
        if (vm.startsWith('tts:')) {
          payload.ttsMode = vm.slice(4);
        } else if (vm.startsWith('clone:')) {
          payload.cloneProvider = vm.slice(6);
        }
        const res = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || '创建任务失败');
        document.getElementById('video-url').value = '';
        window.__lastJobsSig = '';
        await loadJobs();
      } catch (err) {
        alert(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('refresh-btn').addEventListener('click', () => {
      window.__lastJobsSig = '';
      loadStatus();
      loadJobs();
    });

    loadStatus();
    loadJobs();
    setInterval(loadJobs, 2000);
  </script>
</body>
</html>`;
}
