<div align="center">

<a href="https://github.com/SageWhiteDog/earsub/releases/latest">
  <img src="./docs/screenshots/hero-banner.png" alt="EarSub — Subtitles for Your Ears" width="100%" />
</a>

<h1>EarSub — Subtitles for Your Ears</h1>

<p>
  <strong>Turn foreign YouTube videos, X clips, podcasts, and livestreams into natural spoken audio in 15+ languages.</strong><br/>
  Free out of the box with 30 built-in neural voices — or supercharged with <strong>Gemini 4 Live Translate</strong>, ChatGPT Audio, Doubao 3.0, and 1-click Colab MP4 export.
</p>

<p>
  <strong>English</strong> ·
  <a href="./README_ZH.md">简体中文</a> ·
  <a href="https://github.com/SageWhiteDog/earsub/releases/latest"><strong>Download Extension (v0.1.2)</strong></a> ·
  <a href="https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb">Open in Colab</a> ·
  <a href="./PRIVACY.md">Privacy Policy</a> ·
  <a href="https://github.com/SageWhiteDog/earsub/issues">Feedback</a>
</p>

<p>
  <a href="https://github.com/SageWhiteDog/earsub/releases/latest">
    <img src="https://img.shields.io/github/v/release/SageWhiteDog/earsub?style=flat-square&color=0F766E&label=Release" alt="Latest Release" />
  </a>
  <a href="https://chromewebstore.google.com/detail/phmajemadibjdbkadapddihfhpahcfja">
    <img src="https://img.shields.io/badge/Chrome_Web_Store-Under_Review-14B8A6?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome Web Store" />
  </a>
  <a href="https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb">
    <img src="https://img.shields.io/badge/Colab-1--Click_MP4_Dubbing-F9AB00?style=flat-square&logo=googlecolab&logoColor=white" alt="Open in Colab" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/SageWhiteDog/earsub?style=flat-square&color=1E293B" alt="MIT License" />
  </a>
  <a href="https://github.com/SageWhiteDog/earsub/stargazers">
    <img src="https://img.shields.io/github/stars/SageWhiteDog/earsub?style=flat-square&color=F59E0B" alt="GitHub Stars" />
  </a>
</p>

<p>
  <a href="https://twitter.com/intent/tweet?text=EarSub%20%E2%80%94%20Open-source%20Chrome%20extension%20that%20dubs%20YouTube%20%26%20X%20videos%20into%2015%2B%20languages%20with%2030%20free%20voices%20%26%20Gemini%204%20Live%20Translate&url=https://github.com/SageWhiteDog/earsub">
    <img src="https://img.shields.io/badge/Share_on-X-000000?style=flat-square&logo=x&logoColor=white" alt="Share on X" />
  </a>
  <a href="https://www.reddit.com/submit?url=https://github.com/SageWhiteDog/earsub&title=EarSub%20%E2%80%94%20Open-source%20AI%20video%20dubbing%20%26%20Gemini%204%20Live%20Translate%20in%2015%2B%20languages">
    <img src="https://img.shields.io/badge/Share_on-Reddit-FF4500?style=flat-square&logo=reddit&logoColor=white" alt="Share on Reddit" />
  </a>
</p>

<p>
  ❤️ Like EarSub? <strong>Give it a star ⭐</strong> to support open-source, zero-subscription AI dubbing!
</p>

</div>

---

## See It in Action

### 1. Dub Any YouTube Video in 1 Click
Stop squinting at fast subtitles. Click the EarSub capsule (or press `Cmd+Shift+E` / `Ctrl+Shift+E`) to turn 1-hour talks, tutorials, and interviews into natural spoken audio — original audio smoothly ducks to 12%, playback starts after just 2 sentences, and speed auto-fits so lines never get cut off.

<p align="center">
  <img src="./docs/screenshots/en/01-youtube-dubbing.png" alt="Dub Any YouTube Video in 1 Click" width="100%" />
</p>

### 2. Live Translate X Videos & Livestreams — Zero Subtitles Needed
Watching a raw X/Twitter clip, Twitch stream, YouTube Live, or web meeting with **no captions**? Press `Cmd+Shift+L` (`Ctrl+Shift+L` on Windows) to stream browser tab audio directly to **Google Gemini 4 Live Translate** — ~1.8s latency, original speaker voice replication, live translated captions, and automatic sleep on silence so you never waste quota.

<p align="center">
  <img src="./docs/screenshots/en/02-x-live-translate.png" alt="Live Translate X Videos and Livestreams" width="100%" />
</p>

---

## Why EarSub? Three Modes, Zero Subscriptions

| Mode | Best For | Subtitles Needed? | Cost | Where It Runs |
| :--- | :--- | :---: | :--- | :--- |
| **🎧 Caption Dubbing** | YouTube, Bilibili, X videos with captions | Yes | **Free** (30 Edge voices) or BYOK | 100% in Chrome |
| **⚡ Gemini 4 Live Translate** | X raw clips, livestreams, podcasts, any tab | **No** | BYOK (~$0.038/min direct to Google) | 100% in Chrome (`tabCapture`) |
| **☁️ 1-Click Colab MP4** | Offline dubbed HD videos for flights / iPad | **No** (auto Whisper ASR) | Free Colab / BYOK | Google Colab Cloud |

---

## 30-Second Quick Start

### Option A — Install Chrome Extension (No Node.js Required)
> EarSub has been submitted to the Chrome Web Store and is currently under review. While awaiting store approval, you can install the audited release package directly in 30 seconds:

1. Download **`earsub-chrome-extension-v0.1.2.zip`** from [**Releases**](https://github.com/SageWhiteDog/earsub/releases/latest) and unzip it.
2. Open `chrome://extensions/` (works on Chrome, Edge, Arc, and Brave) and enable **Developer mode** (top right).
3. Click **Load unpacked** and select the unzipped folder.
4. Open any YouTube or X video and click the **EarSub** icon — **30 free Microsoft Edge Neural voices work immediately with zero API key!**

### Option B — Export Offline Dubbed MP4 Videos in the Cloud (Google Colab)
Want an offline dubbed 1080p MP4 with soft bilingual subtitles to watch on flights or iPad?
1. Click [**Open in Colab**](https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb).
2. Paste any YouTube or X video URL, choose your target language & voice engine, and run all cells.
3. Download your dubbed HD `.mp4` directly (or save straight to Google Drive).

---

## Built for Global Listeners

### 15+ Languages & 30 Free Neural Voices Built Right In
Fresh installs automatically match your browser language across **English, Simplified & Traditional Chinese, Japanese, Korean, Spanish, French, German, Portuguese, Russian, Italian, Arabic, Hindi, Vietnamese, and Bahasa Indonesia**.

<p align="center">
  <img src="./docs/screenshots/en/03-global-voices-popup.png" alt="15+ Global Languages and 30 Free Built-In Voices" width="100%" />
</p>

### Natural Spoken Rewriting — Listen Eyes-Free Like a Podcast
Instead of reading stiff, fragmented literal captions, EarSub merges broken cues, rewrites them into fluent spoken language, and smoothly adjusts voice speed within natural bounds (`0.95x–1.28x`) so nothing ever overlaps or cuts off.

<p align="center">
  <img src="./docs/screenshots/en/04-eyes-free-podcast.png" alt="Listen Eyes-Free Like a Native Podcast" width="100%" />
</p>

### 100% Open-Source & Private by Design
Zero EarSub backend servers, zero accounts, zero analytics, and zero markup. Every setting and optional API key stays strictly inside your local browser (`chrome.storage.local`) and connects directly only to the AI provider you select.

<p align="center">
  <img src="./docs/screenshots/en/05-private-opensource-colab.png" alt="100% Open-Source Private Architecture and Colab Export" width="100%" />
</p>

---

## Supported Translation & Voice Engines

| Category | Built-In Free | Bring Your Own Key (Direct, Zero Markup) |
| :--- | :--- | :--- |
| **Voice / TTS** | Microsoft Edge Neural (**30 voices, 15 languages**) · Browser Web Speech | **Google Gemini 3.8 TTS** · **OpenAI Audio (`gpt-audio-mini`)** · **Volcengine Doubao 3.0 Expressive** *(best for Chinese & ZH⇄EN)* · Custom OpenAI-compatible TTS |
| **Live Speech-to-Speech** | — | **Google Gemini 4 Live Translate** (`gemini-4-live-translate`, voice replication + auto-pause) |
| **LLM Spoken Translation** | Free Google Translate fallback | **OpenAI** · **Google Gemini** · **Anthropic Claude** · **DeepSeek** · **Alibaba Qwen** (`qwen4-35b-a3b`) · Any OpenAI-compatible endpoint |

> **Recommended Global Picks:**
> - **Free out of the box**: Free Translate + Microsoft Edge Neural (30 voices)
> - **Global multilingual (EN / JA / KO / ES / FR / DE / ...)**: Gemini Live Translate, Gemini 3.8 TTS, or OpenAI `gpt-audio-mini`
> - **Chinese / ZH⇄EN podcast listening**: Volcengine Doubao 3.0 Expressive (`Tuanzi 3.0` / `Xiaotian 3.0`)

---

<details>
<summary><strong>🛠️ Developer Guide: Build from Source, Monorepo & Local Studio Companion</strong></summary>

### Prerequisites
- Node.js `>= 20` and `pnpm >= 10`

### Build & Test
```bash
git clone https://github.com/SageWhiteDog/earsub.git
cd earsub
pnpm install
pnpm typecheck && pnpm test && pnpm build
```
Then load `packages/extension/dist` via `chrome://extensions/` → **Load unpacked**.

### Useful Scripts
- `pnpm package:extension` — Builds, audits for zero leaked paths/keys, and outputs `release/earsub-chrome-extension-vX.Y.Z.zip`.
- `pnpm sync:colab` — Synchronizes `colab/remote_dub_job.py` optimizations cleanly into `colab/earsub_colab_studio.ipynb`.
- `pnpm --filter @earsub/studio start` — Starts the optional local Studio companion server (`http://127.0.0.1:3456`) for local/headless Colab batch dubbing.

### Monorepo Structure
```text
earsub/
├── packages/
│   ├── core/        # Subtitle parser, spoken merger, LLM translators, TTS & Gemini 4 Live protocol
│   ├── extension/   # Chrome MV3 extension (popup, modular options, content capsule, offscreen AudioWorklet)
│   └── studio/      # Optional local companion server & headless Colab orchestrator
├── colab/           # 1-click Google Colab notebook & high-speed cloud dubbing engine
├── scripts/         # Release packaging + privacy audit + Colab notebook sync
└── docs/            # Product visuals & documentation
```

</details>

---

## Roadmap

- [x] Caption dubbing with spoken-style LLM rewriting, 2-sentence fast startup & LRU memory cleanup
- [x] **Gemini 4 Live Translate** (`tabCapture` + Offscreen AudioWorklet + voice replication + silence sleep)
- [x] Global **15+ languages** with auto locale detection & 30 curated free Edge Neural voices
- [x] 9-market Chrome Web Store localization & privacy-audited submission (under review)
- [x] 1-click Google Colab cloud MP4 dubbing notebook
- [ ] Chrome Web Store public listing launch (`phmajemadibjdbkadapddihfhpahcfja`)
- [ ] Short video demo & side-by-side audio samples right in README
- [ ] Multi-speaker voice assignment & custom terminology glossary
- [ ] Firefox / Safari extension port

---

## Star History

<a href="https://star-history.com/#SageWhiteDog/earsub&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=SageWhiteDog/earsub&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=SageWhiteDog/earsub&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=SageWhiteDog/earsub&type=Date" width="100%" />
  </picture>
</a>

---

## Contributing & License

Issues, feature ideas, voice presets, and pull requests are warmly welcome!  
Released under the [**MIT License**](./LICENSE). Privacy details in [**PRIVACY.md**](./PRIVACY.md).
