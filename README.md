<div align="center">

# 🎧 EarSub

**Turn foreign long-form videos & livestreams into natural podcasts in 15+ languages**
*Open-source Chrome extension for eyes-free AI video dubbing, Gemini 4 Live Translate, and 1-click Google Colab offline MP4 dubbing*

[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](./LICENSE)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-2563eb.svg)](#1-install-chrome-extension)
[![Languages: 15+](https://img.shields.io/badge/Languages-15%2B%20Global-0d9488.svg)](#supported-languages--voice-engines)
[![Gemini 4 Live Translate](https://img.shields.io/badge/Gemini%204-Live%20Translate-7c3aed.svg)](#key-modes)
[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb)

**English** · [简体中文](./README_ZH.md) · [Privacy Policy / 隐私政策](./PRIVACY.md)

<br/>

<img src="./docs/screenshots/03-popup-bilingual-showcase.png" alt="EarSub Bilingual Popup & Gemini 4 Live Translate Showcase" width="100%" />

</div>

---

> **Why EarSub?**
> Listening to 1-hour tech keynotes, interviews, and livestreams on YouTube or X while running, commuting, or cooking shouldn't force you to stare at tiny subtitles. EarSub turns foreign videos into natural spoken audio in your own language—**free out of the box**, **100% open source**, and **zero backend servers**.

---

## Key Modes

| Mode | What It Does | Setup Needed | Supported Sites |
| :--- | :--- | :--- | :--- |
| **1. Caption-Based AI Video Dubbing** | Extracts video captions → natural spoken translation → voiceover with adaptive catch-up speed & original audio ducking | **100% Free out of the box** (Free translation + 30 Microsoft Edge neural voices across 15 languages), or BYOK (`gpt-6-luna`, `qwen4-35b-a3b`, Gemini, Claude, DeepSeek + Gemini 3.8 / ChatGPT / Doubao 3.0 TTS) | YouTube, X (Twitter), Bilibili |
| **2. ⚡ Gemini 4 Live Translate** | **Zero captions needed!** Captures tab audio via Chrome MV3 Offscreen `AudioWorklet` for **~1.8s** streaming speech-to-speech translation with original voice replication & auto-pause on silence | Your own Google Gemini API Key (works with Google AI Studio Free Tier) | **Any webpage** (uncaptioned videos, Twitch, X Spaces/Livestreams, web meetings) |
| **3. ☁️ 1-Click Free Colab Offline Export** | Dubs a 30-min foreign video into a synced MP4 with soft subtitles in **2–3 min** directly into your Google Drive (great for iPad Infuse Pro / mobile offline listening) | Free Google account (T4 GPU included) | YouTube, X (Twitter), Bilibili |

<p align="center">
  <img src="./docs/screenshots/04-video-capsule-overlay.png" alt="EarSub In-Video Floating Capsule & Live Subtitles" width="100%" />
</p>

---

## Supported Languages & Voice Engines

EarSub auto-detects your browser language on first install and supports **15 global target languages** (plus **70+ languages** in Gemini 4 Live Translate):

`English` · `简体中文` · `繁體中文` · `日本語` · `한국어` · `Español` · `Français` · `Deutsch` · `Português` · `Русский` · `Italiano` · `العربية` · `हिन्दी` · `Tiếng Việt` · `Bahasa Indonesia`

| Voice Engine | Best For | Key / Cost |
| :--- | :--- | :--- |
| **Microsoft Edge Neural Voices** | **All 15 languages** (30 curated Male & Female voices, zero config) | Free · No API key |
| **Google Gemini 3.8 Native TTS** | **Global multilingual** (EN, JA, KO, ES, FR, DE, PT, RU, AR, HI, etc.) | BYOK (`GEMINI_API_KEY`) |
| **ChatGPT / OpenAI `gpt-audio-mini`** | **Global multilingual** natural conversational speech | BYOK (`OPENAI_API_KEY`) |
| **Volcengine Doubao Seed TTS 3.0** | **Best-in-class Chinese & ZH⇄EN** podcast narration | BYOK (`VOLC_API_KEY`) |
| **Gemini 4 Live Translate** | **70+ languages** real-time speech-to-speech with zero-shot voice replication | BYOK (`GEMINI_API_KEY`, Free Tier supported) |

---

## Highlights & Engineering Details

- **Instant Startup & Smooth Playback**: Fast 2-sentence startup batch cuts time-to-first-audio by 2–3×, backed by 3-way concurrent TTS prefetching, O(log N) binary-search scheduling, zero idle CPU when paused, and LRU Blob URL cleanup (zero memory leaks across SPA feeds).
- **Zero-Echo Live Translate Architecture**: Uses Chrome MV3 `tabCapture` + Offscreen `AudioWorklet` (16 kHz mono PCM upstream, 24 kHz gapless playback downstream) to bypass cross-origin video CORS restrictions completely. Auto-pauses upstream streaming after 4.5s of video silence to save tokens, auto-stops when the tab closes, and uses `contextWindowCompression` + `sessionResumption` for sessions longer than 15 minutes.
- **Privacy First & Minimal Permissions**: All API keys stay strictly inside local `chrome.storage.local` and connect directly to your chosen official endpoints. Mandatory `host_permissions` cover only built-in video sites and official AI APIs; custom third-party Base URLs use `optional_host_permissions` requested on demand. See [PRIVACY.md](./PRIVACY.md).

<details>
<summary><b>📸 View More Screenshots (Global Settings & Gemini 4 Live Translate)</b></summary>
<br/>
<img src="./docs/screenshots/01-options-global-en.png" alt="EarSub Translation & Global Language Settings" width="100%" />
<br/><br/>
<img src="./docs/screenshots/02-live-translate-settings-en.png" alt="EarSub Gemini 4 Live Translate Settings" width="100%" />
</details>

---

## 1. Install Chrome Extension

### Option A: Chrome Web Store *(Submitting soon)*
> Pre-audited Chrome Web Store package (`release/earsub-chrome-extension-v0.1.0.zip`, 166 KB) is ready; store install link will be added right after review approval.

### Option B: Build & Load Locally (1 Minute)
```bash
git clone https://github.com/SageWhiteDog/earsub.git
cd earsub
pnpm install
pnpm build
```
1. Open `chrome://extensions` and enable **Developer mode** (top right).
2. Click **Load unpacked** and select `packages/extension/dist`.
3. Open any YouTube, X, or Bilibili video and click **EarSub Dub** (`⌘⇧E` on Mac / `Ctrl+Shift+E` on Windows) for free eyes-free dubbing!

### Using ⚡ Gemini 4 Live Translate (Any Webpage / Livestream)
1. Click the EarSub toolbar icon → **Open Settings** → Section **4. Gemini 4 Live Translate**.
2. Paste your Google AI Studio `GEMINI_API_KEY` and click **Test Handshake**.
3. On **any foreign video, livestream, or web meeting**, press **`⌘⇧L`** (`Ctrl+Shift+L` on Windows) or click **Start Live Translate** in the popup. Translated speech with original voice replication starts in ~1.8 seconds!

---

## 2. ☁️ 1-Click Free Google Colab Offline MP4 Export

Want to dub a 30–60 minute foreign talk into a synced MP4 with soft subtitles and save it straight to your Google Drive for offline viewing on iPad / phone? Zero local Python setup required:

1. Click the **`Open in Colab`** badge at the top to launch [colab/earsub_colab_studio.ipynb](./colab/earsub_colab_studio.ipynb).
2. Choose **Runtime → Change runtime type**:
   - Captioned video + cloud TTS (Edge / Gemini / ChatGPT / Doubao): **CPU** is fast and sufficient.
   - Uncaptioned video (`faster-whisper` GPU ASR) or Qwen3 voice cloning: **Free T4 GPU** (transcribes 28 min in ~26s!).
3. *(Optional for BYOK)* Add API keys in Colab's left **🔑 Secrets** sidebar (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `DASHSCOPE_API_KEY`, `VOLC_API_KEY`). Leave empty for 100% free Google Translate + Edge Neural Voices.
4. Paste video URL(s) in Cell 1 and press **Runtime → Run all** (`Cmd+F9` / `Ctrl+F9`). Outputs save straight into `Google Drive / EarSub/` and the VM auto-disconnects when done!

---

## 3. Architecture & Monorepo Layout

```mermaid
flowchart LR
  subgraph Chrome["Chrome MV3 Extension (100% Standalone · Zero Backend)"]
    A["YouTube / X / Bilibili Captions"] --> B["Spoken Translation (Free / GPT / Qwen4 / Gemini / Claude / DeepSeek)"]
    B --> C["TTS Synthesis (Edge Free / Gemini 3.8 / ChatGPT / Doubao 3.0)"]
    C --> D["Zero-Overlap Adaptive Playback + Live Subtitles"]
    E["Any Tab Audio (tabCapture)"] --> F["Offscreen 16kHz PCM Worklet"]
    F <--> G["Gemini 4 Live Translate WebSocket"]
    G --> H["24kHz Gapless Audio + Ducked Original + Live Captions"]
  end

  subgraph Offline["Optional Offline Export (1-Click Free Colab / Local Studio)"]
    I["yt-dlp Split Download"] --> J["faster-whisper GPU ASR"]
    J --> K["8×9 Streaming Translate & Dub Pipeline"]
    K --> L["libsndfile In-Memory Mix + Parallel AAC → Google Drive"]
  end
```

- `packages/core/` — Pure TypeScript core engine (subtitle parsing/merging, LLM translation, Edge / Gemini / OpenAI / Doubao TTS, Gemini 4 Live Translate protocol, cost estimation, Vitest unit tests)
- `packages/extension/` — Chrome MV3 extension (React 19 popup & modular settings, floating capsule, Offscreen live translation engine)
- `packages/studio/` — Optional local companion server (`pnpm studio`) for Apple Silicon local dubbing or headless Colab CLI orchestration
- `colab/` — 1-click Google Colab notebook & fast cloud dubbing engine

### Development Commands
```bash
pnpm typecheck           # Type-check all packages
pnpm test                # Run @earsub/core unit tests (Vitest)
pnpm build               # Build core, Chrome extension, and studio
pnpm package:extension   # Build, run zero-leak privacy audit, and zip Chrome Web Store package
pnpm sync:colab          # Regenerate colab/earsub_colab_studio.ipynb from colab/remote_dub_job.py
```

---

## Feedback & Community

If EarSub saves your eyes from staring at subtitles, a **⭐ Star** on GitHub means the world!

- Feature requests, bug reports, or new site adapters: open an [Issue](https://github.com/SageWhiteDog/earsub/issues).
- **Prefer a zero-config hosted cloud option without setting up API keys or Colab?** Let me know in Issues/Discussions—if there is enough interest, I will consider offering an optional turnkey cloud tier while keeping the core extension forever free & MIT open source.

## License

[MIT License](./LICENSE)
