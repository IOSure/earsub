<div align="center">

<a href="https://github.com/SageWhiteDog/earsub/releases/latest">
  <img src="./docs/screenshots/hero-banner.png" alt="EarSub 耳译 — 给耳朵装上双语字幕" width="100%" />
</a>

<h1>EarSub（耳译）— 给耳朵装上双语字幕</h1>

<p>
  <strong>把 YouTube、X（Twitter）、B站的外语长视频、播客和直播，一键变成自然顺耳的母语配音。</strong><br/>
  安装即免费自带 30 款神经语音；中文首推<strong>豆包 3.0 情感配音</strong>，无字幕视频与直播一键开启 <strong>Gemini 4 实时同传</strong>，更支持 Google Colab 一键云端导出离线高清 MP4。
</p>

<p>
  <a href="./README.md">English</a> ·
  <strong>简体中文</strong> ·
  <a href="https://github.com/SageWhiteDog/earsub/releases/latest"><strong>下载扩展包（v0.1.2）</strong></a> ·
  <a href="https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb">一键打开 Colab</a> ·
  <a href="./PRIVACY.md">隐私政策</a> ·
  <a href="https://github.com/SageWhiteDog/earsub/issues">问题反馈</a>
</p>

<p>
  <a href="https://github.com/SageWhiteDog/earsub/releases/latest">
    <img src="https://img.shields.io/github/v/release/SageWhiteDog/earsub?style=flat-square&color=0F766E&label=Release" alt="最新版本" />
  </a>
  <a href="https://chromewebstore.google.com/detail/phmajemadibjdbkadapddihfhpahcfja">
    <img src="https://img.shields.io/badge/Chrome_Web_Store-审核中-14B8A6?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome 商店审核中" />
  </a>
  <a href="https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb">
    <img src="https://img.shields.io/badge/Colab-一键云端导出_MP4-F9AB00?style=flat-square&logo=googlecolab&logoColor=white" alt="Open in Colab" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/SageWhiteDog/earsub?style=flat-square&color=1E293B" alt="MIT License" />
  </a>
  <a href="https://github.com/SageWhiteDog/earsub/stargazers">
    <img src="https://img.shields.io/github/stars/SageWhiteDog/earsub?style=flat-square&color=F59E0B" alt="GitHub Stars" />
  </a>
</p>

<p>
  ❤️ 觉得 EarSub 好用？欢迎点一颗 <strong>Star ⭐</strong> 支持零订阅、纯开源的 AI 视频盲听工具！
</p>

</div>

---

## 实景效果一览

### 1. YouTube 外语长视频，一键变中文播客
不用再死盯密密麻麻的小字幕。点击视频右上角的 EarSub 悬浮胶囊（或按快捷键 `Cmd+Shift+E` / `Ctrl+Shift+E`），自动压低原声至 12%、将破碎字幕改写为自然中文口语，**首段 2 句极速起播**，智能微调语速绝不吞字截断。

<p align="center">
  <img src="./docs/screenshots/zh/01-youtube-dubbing.png" alt="YouTube 外语长视频一键变中文播客" width="100%" />
</p>

### 2. 刷 X（Twitter）视频与直播，无字幕也能实时同传
遇到 X 刚发的无字幕技术演示、YouTube / Twitch 直播或外语播客？按下 `Cmd+Shift+L`（Windows：`Ctrl+Shift+L`），直接捕获当前标签页音频流直连 **Google Gemini 4 Live Translate**——~1.8 秒低延迟、支持原声复刻与实时译文字幕，暂停静音 4.5 秒自动休眠省流。

<p align="center">
  <img src="./docs/screenshots/zh/02-x-live-translate.png" alt="刷 X 视频与直播无字幕也能实时同传" width="100%" />
</p>

---

## 为什么选择 EarSub？三大模式互补，零会员抽成

| 模式 | 最适合的场景 | 需要字幕吗？ | 费用 | 运行位置 |
| :--- | :--- | :---: | :--- | :--- |
| **🎧 字幕盲听配音** | YouTube / B站 / X 带字幕长视频 | 需要 | **免费**（30 款 Edge 语音）或自带 Key | 100% 浏览器内 |
| **⚡ Gemini 4 实时同传** | X 无字幕视频、直播、播客、任意网页 | **不需要** | 自带 Key（直连 Google，约 ¥0.27/分钟） | 100% 浏览器内 |
| **☁️ 一键 Colab 离线 MP4** | 下载高清中文配音版到 iPad / 飞机离线看 | **不需要**（自动听写） | 免费 Colab / 自带 Key | Google Colab 云端 |

---

## 30 秒极速上手

### 方式一：安装 Chrome 插件（无需 Node.js，解压即用）
> EarSub 已提交 Chrome 应用商店正在审核中；等待过审期间，你可以直接下载通过安全自检的 Release 压缩包，30 秒装好：

1. 前往 [**Releases 页面**](https://github.com/SageWhiteDog/earsub/releases/latest) 下载 **`earsub-chrome-extension-v0.1.2.zip`** 并解压。
2. 在 Chrome / Edge / Arc / Brave 地址栏打开 `chrome://extensions/`，开启右上角 **「开发者模式」**。
3. 点击 **「加载已解压的扩展程序」**，选中刚解压出来的文件夹。
4. 打开任意 YouTube 或 X 视频，点击工具栏 EarSub 图标即可开始盲听——**内置 30 款微软 Edge 免费神经语音，无需填任何 Key 就能直接听！**

### 方式二：一键 Google Colab 云端生成离线高清 MP4
想把 1 小时英文硬核演讲转成带双语软字幕的高清中文配音 MP4，传到网盘在 iPad（如 Infuse）上舒舒服服离线看？
1. 点击 [**一键在 Colab 中打开**](https://colab.research.google.com/github/SageWhiteDog/earsub/blob/main/colab/earsub_colab_studio.ipynb)。
2. 粘贴 YouTube 或 X 链接，选好目标语言和音色（支持 Whisper 极速听写 + 豆包 3.0 段落连读），点击全部运行。
3. 几分钟后直接下载成品 `.mp4`（或直传你的 Google Drive）。

---

## 核心体验细节

### 覆盖全球 15+ 语种，免费音色 + 旗舰音色自由选
首次安装自动匹配你的浏览器语言，支持简中、繁中、英、日、韩、西、法、德、葡、俄、意、阿、印、越、印尼语共 **15 种语言**。

<p align="center">
  <img src="./docs/screenshots/zh/03-global-voices-popup.png" alt="覆盖全球 15+ 语种与精选音色" width="100%" />
</p>

### 拒绝“机器人念碎字幕”，像听播客一样顺耳
针对外语长视频专门优化了口语重写与时间轴算法：先聚合碎片字幕再做上下文口语改写，并用自适应语速贴合原说话人节奏，写代码、通勤、做家务时闭眼也能无障碍听完。

<p align="center">
  <img src="./docs/screenshots/zh/04-eyes-free-podcast.png" alt="像听中文播客一样闭眼盲听" width="100%" />
</p>

### 100% MIT 开源，零中转服务器
无需注册账号、无会员订阅、无数据埋点。你的全部设置与可选 API Key 只保存在本机浏览器（`chrome.storage.local`），请求直连你所选的 AI 官方接口，绝不经过任何第三方服务器。

<p align="center">
  <img src="./docs/screenshots/zh/05-private-opensource-colab.png" alt="100% MIT 开源与零中转隐私架构" width="100%" />
</p>

---

## 推荐搭配方案

| 使用偏好 | 翻译引擎 | 配音引擎 | 特点 |
| :--- | :--- | :--- | :--- |
| **零成本开箱即用** | 内置免费翻译 | 微软 Edge 免费神经语音（30 款） | 免填任何 API Key，装完即听 |
| **中文播客顶配听感** | DeepSeek / 通义千问 / OpenAI / Gemini | **火山豆包 3.0 情感配音**（团子 / 小天） | 极度自然、富有情绪起伏，适合长视频盲听 |
| **全球其他语种（英/日/韩/欧亚）** | Gemini / OpenAI / Claude | **Gemini 3.8 TTS** 或 **ChatGPT Audio** | 多语种发音地道，无需国内云账号 |
| **无字幕视频 / 直播秒翻** | 端到端音频直翻 | **Google Gemini 4 Live Translate** | 无需字幕，原声复刻 + 自动静音休眠省流 |

---

<details>
<summary><strong>🛠️ 开发者指南：源码构建、目录结构与本机 Studio 伴侣</strong></summary>

### 环境要求
- Node.js `>= 20` 与 `pnpm >= 10`

### 本地编译与测试
```bash
git clone https://github.com/SageWhiteDog/earsub.git
cd earsub
pnpm install
pnpm typecheck && pnpm test && pnpm build
```
编译产物位于 `packages/extension/dist`，在 `chrome://extensions/` 加载即可调试。

### 常用工程命令
- `pnpm package:extension` — 一键编译、执行零隐私路径/密钥自检并打包 `release/earsub-chrome-extension-vX.Y.Z.zip`。
- `pnpm sync:colab` — 将 `colab/remote_dub_job.py` 的全部优化同步写入 `colab/earsub_colab_studio.ipynb`。
- `pnpm --filter @earsub/studio start` — 启动可选的本机伴侣服务（`http://127.0.0.1:3456`），用于本机或无头 Colab 批量配音任务调度。

### 仓库结构
```text
earsub/
├── packages/
│   ├── core/        # 字幕解析、短句聚合、多厂商翻译、TTS 合成与 Gemini 4 实时同传协议
│   ├── extension/   # Chrome MV3 插件（弹窗、模块化设置页、悬浮胶囊、Offscreen AudioWorklet）
│   └── studio/      # 可选本机伴侣服务与 Colab 云端调度器
├── colab/           # 一键网页版 Google Colab 笔记本与云端极速配音引擎
├── scripts/         # 商店打包、隐私扫描与 Colab 同步脚本
└── docs/            # 中英文实景展示图与文档
```

</details>

---

## 开发路线图（Roadmap）

- [x] 字幕口语化重写、2 句极速起播与 LRU 内存自动回收
- [x] **Gemini 4 实时同传**（`tabCapture` + AudioWorklet + 原声复刻 + 静音自动休眠）
- [x] 全球 **15+ 语种**自动匹配 + 30 款内置免费 Edge 神经语音
- [x] Chrome Web Store 全球 9 语种上架提交（审核中）
- [x] 一键 Google Colab 导出离线高清 MP4 笔记本
- [ ] Chrome 应用商店正式上线发布
- [ ] 在 README 嵌入 20 秒原声 vs 配音对比短视频
- [ ] 多说话人自动分角色配音 & 自定义专业术语表
- [ ] 适配 Firefox / Safari 浏览器

---

## Star 趋势

<a href="https://star-history.com/#SageWhiteDog/earsub&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=SageWhiteDog/earsub&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=SageWhiteDog/earsub&type=Date" />
    <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=SageWhiteDog/earsub&type=Date" width="100%" />
  </picture>
</a>

---

## 参与贡献 & 开源协议

欢迎提交 Issue、功能建议、新语种音色预设或 Pull Request！  
本项目基于 [**MIT License**](./LICENSE) 开源，隐私说明详见 [**PRIVACY.md**](./PRIVACY.md)。
