# Privacy Policy / 隐私政策 — EarSub（耳译）

*Last updated: 2026-12-06*

## 简体中文

**EarSub（耳译）是一款 MIT 开源、零后端服务器、隐私优先的 Chrome 浏览器扩展。**

1. **我们不收集任何个人数据**
   - EarSub 没有自建后端数据库、没有用户追踪、没有埋点分析，也不会向开发者或任何无关第三方发送你的浏览历史、视频链接、字幕内容、音频流或 API 密钥。
2. **本地存储（`storage` 权限）**
   - 你的语言偏好、音量/语速设置以及自行填写的 API Key 仅存储在你本机浏览器的 `chrome.storage.local` 中，随时可在扩展设置页清空或随卸载扩展彻底删除。
3. **你主动选择的外部 AI 服务商**
   - 当你点击开启配音或实时同传时，扩展仅将当前视频的字幕文本或当前标签页音频流**直接发送给你自己选定的官方服务商**（如 Google Translate / Microsoft Edge TTS / OpenAI / Google Gemini / Anthropic / DeepSeek / 阿里云百炼 / 火山引擎豆包），受对应服务商的官方隐私政策约束。
4. **各项 Chrome 权限用途说明**
   - `storage`：在本地保存用户的偏好设置与自带 API Key。
   - `tabs` / `activeTab`：识别当前标签页是否为支持的视频网站，并响应用户点击插件图标或快捷键（`⌘⇧E` / `⌘⇧L`）。
   - `tabCapture` / `offscreen`：**仅在用户主动触发「Gemini 4 实时同传」时**抓取当前活动标签页的音频流进行实时语音翻译，并在离屏音频上下文中播放译音；停止同传或关闭标签页后立即释放全部音频轨道并关闭离屏文档，绝不录制或留存音频文件。
   - `declarativeNetRequest`：仅用于为微软 Edge 免费神经语音（`speech.platform.bing.com`）设置合规的 WebSocket 请求头，不影响其他任何网站。
   - `host_permissions` / `optional_host_permissions`：仅包含支持的视频站（YouTube、B站、X）及其字幕 CDN、内置官方 AI API 域名及本机可选 Studio 地址（`127.0.0.1` / `localhost`）。若你配置了自定义 OpenAI 兼容代理域名，扩展仅在你测试时通过 `optional_host_permissions` 按需向你申请该单一域名权限。

---

## English

**EarSub is an open-source (MIT), zero-backend, privacy-first Chrome extension.**

1. **Zero Data Collection**
   - EarSub operates with no developer backend servers, no analytics, no telemetry, and no tracking. Your browsing history, video URLs, subtitles, audio streams, and API keys are never sent to the developer.
2. **Local-Only Storage (`storage`)**
   - All preferences and user-supplied API keys (BYOK) are stored strictly in your local browser (`chrome.storage.local`) and deleted when you clear settings or uninstall the extension.
3. **Direct Connections to User-Selected Providers**
   - Only when you explicitly start dubbing or live translation does EarSub send caption text or tab audio directly from your browser to the official AI provider you configured (e.g., Google Translate, Microsoft Edge TTS, OpenAI, Google Gemini, Anthropic, DeepSeek, Alibaba DashScope, or Volcengine Doubao).
4. **Permission Justification**
   - `storage`: Persist local user settings and BYOK credentials.
   - `tabs` / `activeTab`: Detect the active tab and handle explicit user toolbar clicks or keyboard shortcuts (`Cmd/Ctrl+Shift+E`, `Cmd/Ctrl+Shift+L`).
   - `tabCapture` / `offscreen`: Used **only when you explicitly activate Gemini 4 Live Translate** to capture audio from the active tab without CORS silence and play back the real-time translated audio stream. All media tracks and offscreen contexts are immediately closed when you stop or close the tab; no audio is stored.
   - `declarativeNetRequest`: Applies required WebSocket headers exclusively to `speech.platform.bing.com` for free Microsoft Edge TTS playback.
   - `host_permissions` & `optional_host_permissions`: Scoped strictly to supported video sites (YouTube, Bilibili, X), their subtitle CDNs, built-in official AI APIs, and optional local Studio (`127.0.0.1`/`localhost`). Any custom third-party API domain is requested on demand via `optional_host_permissions`.
