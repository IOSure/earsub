# EarSub Cloud Studio · Google Colab 一键云端配音使用指南

通过 Google Colab 云端虚拟机（**免费 Google 账号即自带 T4 GPU**，付费 Pro / AI Ultra 可选 L4 / A100），你可以零本地环境、**2～3 分钟**把一条 30 分钟外语长视频（YouTube / X / B站）合成为 **中文配音 + 精准中文字幕 MP4**，并直接存入你自己的 **Google Drive `/EarSub` 文件夹**。

---

## 一、快速打开（4 步出片）

1. 在仓库根目录 README 点击 **`Open in Colab`** 徽章（或将本仓库中的 `colab/earsub_colab_studio.ipynb` 上传到你的 Google Drive 后用 Google Colaboratory 打开）。
2. **按需选最省的运行时**（右上角「代码执行程序」→「更改运行时类型」）：
   - **有字幕 + 云端配音（豆包 3.0 / Edge 免费 / Gemini / ChatGPT）**：选普通 **CPU** 就足够，启动仅需几秒；
   - **无字幕（需 GPU Whisper 听写）或 Qwen3 原声克隆**：选 **T4 GPU**（免费账号可用，28 分钟听写仅约 26 秒）或 **L4 GPU**。
3. **保存 API Key（仅需配置一次；纯免费模式可跳过）**：
   - 点 Colab 左侧的 **🔑 钥匙图标（Secrets）**，添加你要用的密钥并打开右侧「笔记本访问权限」开关：
     - `OPENAI_API_KEY`（推荐用于 `gpt-6-luna` 口语翻译）
     - `VOLC_API_KEY`（火山引擎豆包语音 3.0 单串 API Key）
     - `GEMINI_API_KEY` 或 `GOOGLE_API_KEY`（Gemini 翻译 / 3.8 语音）
     - `DASHSCOPE_API_KEY`（通义千问 `qwen4-35b-a3b`）
     - `DEEPSEEK_API_KEY` / `ANTHROPIC_API_KEY`
4. 在 **第 1 格表单** 粘贴视频链接 → 选好翻译与配音 → 菜单点击 **「代码执行程序 → 全部运行」**（`Cmd+F9` / `Ctrl+F9`），弹窗授权挂载你的 Google Drive 即可！
   - 默认开启 `AUTO_DISCONNECT_WHEN_DONE = True`，跑完落盘 Google Drive 后会自动断开释放虚拟机，绝不挂机浪费算力。

---

## 二、常见技巧

### 1. 遇到 YouTube “Sign in to confirm you're not a bot” 校验怎么办？
YouTube 偶尔会对云端数据中心 IP 做校验，一次性解决即可：
1. 在 Chrome 安装开源扩展 **Get cookies.txt LOCALLY**；
2. 登录 YouTube 后导出 `cookies.txt`；
3. 上传到你的 **`Google Drive / EarSub / cookies.txt`**，云端引擎会自动识别并加载（X / Twitter 与 B站一般无需 cookies）。

### 2. 一次批量跑多条视频
可以直接在表单 `BATCH_VIDEO_URLS` 中一行粘贴一条链接，或者将链接写进 **`Google Drive / EarSub / queue.txt`**（留空表单 `VIDEO_URL`），一次跑完所有视频并自动关机。

### 3. 极客无头 CLI 进阶玩法
如果你本机安装了 `google-colab-cli` 与 `rclone`，也可直接通过 `colab/run_on_colab.py` 在终端无界面自动选卡、跑完 3 秒内网直传并自动停机：

```bash
python3 colab/run_on_colab.py --url "https://x.com/..." --gpu auto
```
