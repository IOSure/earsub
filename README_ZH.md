<div align="center">

# 🎧 EarSub（耳译）

**把全网外语长视频变成你的母语播客 · 开源 15+ 语言盲听配音 & Gemini 4 实时同传套件**

[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](./LICENSE)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-2563eb.svg)](#一安装与快速上手)
[![Languages: 15+](https://img.shields.io/badge/全球语言-15%2B%20语种-0d9488.svg)](#支持语言与语音引擎)
[![Gemini 4 Live Translate](https://img.shields.io/badge/Gemini%204-Live%20Translate-7c3aed.svg)](#核心模式一览)
[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb)

[English](./README.md) · **简体中文** · [隐私政策 / Privacy](./PRIVACY.md)

<br/>

<img src="./docs/screenshots/03-popup-bilingual-showcase.png" alt="EarSub 双语弹窗与 Gemini 4 实时同传界面" width="100%" />

</div>

---

> 🏃 **为什么做这个项目？**
> 跑步、通勤、做家务时，很想听 YouTube 和 X (Twitter) 上刚发布的英文硬核访谈与技术演讲，但一直盯着小字幕实在太累，成熟播客中配 App 又覆盖不到最新刷到的冷门视频和直播。于是做了 **EarSub（耳译）**——装上就能免费盲听，支持 15+ 全球语言，也支持接入你自己的顶级语音与大模型 API，完全开源、无任何后端追踪。

---

## 核心模式一览

| 使用场景 | 能力亮点 | 需要什么条件？ | 适用网站 |
| :--- | :--- | :--- | :--- |
| **1. 网页字幕盲听配音** | 自动抓取原视频字幕 → 口语化翻译 → 自然语音朗读 + 智能自适应语速 + 原声压低留氛围 | **零配置永久免费**（免费机翻 + 15 语言 30 款 Edge 神经语音）；可选自带豆包 3.0 / Gemini 3.8 / ChatGPT / Qwen4 / Claude / DeepSeek Key | YouTube、X (Twitter)、B站 |
| **2. ⚡ Gemini 4 实时同传** | **无需原视频自带字幕！** 直接抓取标签页音频走 WebSocket 流式同传，延迟 **~1.8 秒**，支持**原声复刻**与暂停 4.5 秒自动省流休眠 | 填入你自己的 Google Gemini API Key（AI Studio 免费层即可体验） | **全网任意网页**（含无字幕视频、Twitch、X 直播、在线会议等） |
| **3. ☁️ 一键 Colab 离线导出** | 把 30 分钟外语长视频在云端 **2～3 分钟** 合成为带精准软字幕的配音 MP4，直传你的 Google Drive（适配 iPad Infuse Pro / 手机离线看） | 免费 Google 账号即可（自带 T4 GPU）；纯免费 Edge 语音零花钱，也支持豆包 3.0 段落连读 / Gemini / OpenAI / Qwen3 原声克隆 | YouTube、X (Twitter)、B站 |

<p align="center">
  <img src="./docs/screenshots/04-video-capsule-overlay.png" alt="EarSub 视频内悬浮胶囊与实时字幕效果" width="100%" />
</p>

---

## 支持语言与语音引擎

首次安装会自动根据浏览器语言匹配你的母语目标配音，内置 **15 种全球主流语言**（Gemini 4 实时同传支持 **70+ 语言**）：

`简体中文` · `繁體中文` · `English` · `日本語` · `한국어` · `Español` · `Français` · `Deutsch` · `Português` · `Русский` · `Italiano` · `العربية` · `हिन्दी` · `Tiếng Việt` · `Bahasa Indonesia`

| 语音引擎 | 最擅长语言 | 费用与配置 |
| :--- | :--- | :--- |
| **微软 Edge 免费神经语音** | **全部 15 种语言**（每种均内置男女声精选，零配置即听） | 永久免费 · 无需 Key |
| **火山引擎 · 豆包语音 3.0** | **中文与中英混合首选**（播客级自然度，支持段落连读） | 自带 `VOLC_API_KEY` |
| **Google Gemini 3.8 原生语音** | **全球多语种主力**（英/日/韩/西/法/德/葡/俄/阿/印等均极自然） | 自带 `GEMINI_API_KEY` |
| **ChatGPT / OpenAI `gpt-audio-mini`** | **全球多语种自然口语**（自动复用 OpenAI 翻译 Key） | 自带 `OPENAI_API_KEY` |
| **Gemini 4 Live Translate** | **70+ 语言实时同传**，支持零样本原声复刻与预设音色 | 自带 `GEMINI_API_KEY`（支持免费层） |

---

## 核心工程优化

- **极速起播 + 零内存泄漏**：首句采用 **2 句极速起播批次**（起播延迟降低 2～3 倍），后台 3 路并发预合成，二分查找 O(log N) 调度、暂停零 CPU 轮询，并带 LRU 音频缓存自动 `revokeObjectURL`。
- **零回声跨域实时同传**：采用 Chrome MV3 官方 `tabCapture` + Offscreen `AudioWorklet`（16kHz 上行 + 24kHz 无缝播报），彻底绕过跨域视频静音限制；视频暂停静音超 4.5 秒自动休眠省流，关闭标签页瞬间自动停表，开启 `slidingWindow` + `sessionResumption` 突破 15 分钟上限。
- **隐私与最小权限**：所有 API Key 仅存本地 `chrome.storage.local`，直连官方接口、零后端中转；`manifest.json` 严格收窄为精确内置域名，自定义代理地址仅按需动态申请。详见 [PRIVACY.md](./PRIVACY.md)。

<details>
<summary><b>📸 展开查看更多界面截图（全球语言配置 & Gemini 4 实时同传设置）</b></summary>
<br/>
<img src="./docs/screenshots/01-options-global-en.png" alt="EarSub 翻译与多语种设置页" width="100%" />
<br/><br/>
<img src="./docs/screenshots/02-live-translate-settings-en.png" alt="EarSub Gemini 4 实时同传设置页" width="100%" />
</details>

---

## 一、安装与快速上手

### 方式 1：Chrome 应用商店 *（即将上线）*
> 审核包（`release/earsub-chrome-extension-v0.1.0.zip`，166 KB）已通过隐私与权限自检，审核通过后将在此放出一键安装链接。

### 方式 2：本地构建加载（1 分钟）
```bash
git clone https://github.com/SageWhiteDog/earsub.git
cd earsub
pnpm install
pnpm build
```
1. 打开 Chrome 输入 `chrome://extensions`，开启右上角 **「开发者模式」**；
2. 点击 **「加载已解压的扩展程序」**，选择 **`packages/extension/dist`** 文件夹；
3. 打开任意 YouTube / X / B站视频，点击右上角 **「EarSub 听配音」**（快捷键 `⌘⇧E` / `Ctrl+Shift+E`）即可开始免费盲听！

### 开启全网「⚡ Gemini 4 实时同传」（无字幕 / 直播）
1. 点击浏览器右上角 EarSub 图标 → **「打开完整设置」** → 滑到 **第 4 节「Gemini 4 实时同传」**；
2. 填入你的 Google AI Studio `GEMINI_API_KEY`，点一下 **「一键测试同传握手」**；
3. 在**任意外语视频或直播网页**按 **`⌘ + Shift + L`**（Windows 为 `Ctrl + Shift + L`）或点弹窗按钮，约 1.8 秒即可听到带原声复刻的实时同传与滚动字幕！

---

## 二、☁️ 4 步免费 Google Colab 离线导出配音 MP4

想把 30～60 分钟外语长访谈合成高清配音 MP4 存进 Google Drive，在 iPad（如 Infuse Pro）或手机上离线看？无需在电脑装任何 Python 环境：

1. 点击顶部 **`Open in Colab`** 徽章打开 [colab/earsub_colab_studio.ipynb](./colab/earsub_colab_studio.ipynb)；
2. 右上角 **「代码执行程序 → 更改运行时类型」**：
   - 视频自带字幕 + 云端 TTS（Edge / 豆包 / Gemini / ChatGPT）：选普通 **CPU** 即可；
   - 无字幕需听写或想体验 Qwen3 原声克隆：选免费 **T4 GPU**（28 分钟听写仅约 26 秒）；
3. （可选，纯免费模式可跳过）点击 Colab 左侧 **🔑 Secrets** 钥匙图标填入 `OPENAI_API_KEY` / `VOLC_API_KEY` / `GEMINI_API_KEY` / `DASHSCOPE_API_KEY` 并打开访问开关；
4. 在第 1 格粘贴视频链接、选择目标语言与音色 → 按 **`Cmd+F9` / 全部运行** → 弹窗允许挂载你的 Google Drive，2～3 分钟后成品 MP4 直达 `Google Drive / EarSub/`，完成后自动释放虚拟机停表！

> 更多批量队列 `queue.txt`、YouTube cookies 与本地 CLI 玩法详见：[Google Colab 云端配音使用指南](./colab/Google_Colab_A100云端配音使用指南.md)

---

## 三、常用开发命令

```bash
pnpm typecheck           # 全仓 TypeScript 严格检查
pnpm test                # 运行 @earsub/core 单元测试（Vitest）
pnpm build               # 构建 core + extension + studio
pnpm package:extension   # 构建、零隐私自检并打包 Chrome Web Store 上传 ZIP
pnpm sync:colab          # 从 colab/remote_dub_job.py 一键同步刷新 .ipynb
```

---

## 四、交流与反馈

如果 EarSub 帮你省下了盯字幕的时间，欢迎在右上角点一颗 **⭐ Star**，这是持续维护的最大动力！

- 遇到 Bug 或想支持更多网站 / 语言：欢迎提 [GitHub Issue](https://github.com/SageWhiteDog/earsub/issues)；
- **如果你不想自己折腾 API Key 或 Google Colab，希望有一个开箱即用的云端托管版**：欢迎在 Issue / Discussions 留言告诉我，需求足够多时我会考虑提供可选的免配置云端版（开源插件本体将永久保持 MIT 免费开源）。

## License

[MIT License](./LICENSE)
