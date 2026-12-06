#!/usr/bin/env python3
"""
Generates colab/earsub_colab_studio.ipynb directly from colab/remote_dub_job.py
(single source of truth, zero outdated duplicated code).
"""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENGINE_PATH = ROOT / "colab" / "remote_dub_job.py"
OUT_NB_PATH = ROOT / "colab" / "earsub_colab_studio.ipynb"


def to_lines(text: str) -> list:
    lines = text.splitlines(keepends=True)
    if lines and not lines[-1].endswith("\n"):
        return lines
    return lines


def make_markdown_cell(text: str) -> dict:
    return {
        "cell_type": "markdown",
        "metadata": {},
        "source": to_lines(text.strip() + "\n"),
    }


def make_code_cell(code: str, collapsed: bool = False) -> dict:
    meta = {"cellView": "form"} if "#@title" in code and collapsed else {}
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": meta,
        "outputs": [],
        "source": to_lines(code.strip() + "\n"),
    }


def main():
    engine_code = ENGINE_PATH.read_text(encoding="utf-8")

    cell0_md = """# 🎧 EarSub Cloud Studio · Google Colab 一键云端配音工作台

把任意外语长视频（YouTube / X(Twitter) / B站）在云端 **2～3 分钟** 自动合成为 **中文配音 + 精准中文字幕 MP4**，直接写入你的 **Google Drive `/EarSub` 文件夹**（支持 iPad Infuse Pro / 手机网盘直看）。

**无需本地装环境、支持免费 Google 账号 T4 GPU、跑完自动断开释放显卡不白扣算力！**

---

### 🔑 首次使用（只需配一次，约 1 分钟）
1. **选择运行时**（右上角「代码执行程序」→「更改运行时类型」）：
   - **有字幕 + 云端配音（豆包 / Edge / Gemini / ChatGPT）**：普通 **CPU** 就够了，极速省算力；
   - **无字幕（需 Whisper 听写）或 Qwen3 原声克隆**：选 **T4 GPU**（免费账号可用，28 分钟听写仅 ~26 秒！）或 **L4 GPU**。
2. **添加 API Key（可选 · 纯免费模式可跳过）**：点击最左侧 **🔑 密钥（Secrets）**，添加你想用的平台 Key 并打开右侧「笔记本访问权限」开关：

| 平台 | Secrets 名称（自动兼容常见别名） | 用途 |
| :--- | :--- | :--- |
| **纯免费零配置** | *无需任何 Key* | 选「免费机翻 + Edge 免费语音」直接跑 |
| **ChatGPT (OpenAI)** | `OPENAI_API_KEY` | `gpt-6-luna` 口语翻译（30 分钟约 ¥0.05）或 ChatGPT TTS |
| **火山引擎 · 豆包 3.0** | `VOLC_API_KEY` *(单串 Key)* | 豆包 3.0 旗舰播客音色（团子 / 小天，段落连读自然度拉满） |
| **Google Gemini** | `GOOGLE_API_KEY` 或 `GEMINI_API_KEY` | Gemini 翻译 / Gemini 3.8 原生语音 |
| **通义千问 (Qwen)** | `DASHSCOPE_API_KEY` 或 `QWEN_API_KEY` | 最新开源 `qwen4-35b-a3b` 极低价中文翻译 |
| **DeepSeek / Claude** | `DEEPSEEK_API_KEY` / `ANTHROPIC_API_KEY` | 可选大模型翻译 |

---

### 🚀 日常出片（只需 2 步）
1. 在下方 **第 1 格** 粘贴视频链接、选好翻译与配音音色；
2. 菜单点 **「代码执行程序 → 全部运行」**（快捷键 `Cmd+F9` / `Ctrl+F9`），弹窗点一下 **「允许挂载 Google Drive」** 即可！
"""

    cell1_form = r'''#@title 1️⃣ 粘贴视频链接 & 选择翻译/配音（填完按 Cmd+F9 / 全部运行即可）
import os

# ======================== 1. 粘贴视频链接 ========================
VIDEO_URL = ""  #@param {type:"string"}

# 想一次批量跑多条时，一行一条贴在下面三引号里；单条任务留空即可
BATCH_VIDEO_URLS = """
"""

# ======================== 2. 选择翻译与配音 ========================
TRANSLATOR = "openai:gpt-6-luna（推荐 · 口语自然 · 30分钟约¥0.05）"  #@param ["free:google（永久免费机翻 · 零配置）", "openai:gpt-6-luna（推荐 · 口语自然 · 30分钟约¥0.05）", "qwen:qwen4-35b-a3b（通义千问最新 · 中文地道低价）", "gemini:gemini-3.5-flash-lite（Gemini 极速低价）", "deepseek:deepseek-flash（DeepSeek 极速低价）", "claude:claude-haiku-5-5（Claude 口语细腻）"]

VOICE_CHOICE = "volcengine:multi_female_tuanzi_v3_uranus_bigtts（豆包 3.0 团子 · 中文首选女声）"  #@param ["edge:zh-CN-XiaoxiaoNeural（Edge Free · 中文女声 · ¥0）", "edge:en-US-JennyNeural（Edge Free · English Female · $0）", "edge:ja-JP-NanamiNeural（Edge Free · 日本語 · $0）", "edge:es-ES-ElviraNeural（Edge Free · Español · $0）", "volcengine:multi_female_tuanzi_v3_uranus_bigtts（豆包 3.0 团子 · 中文首选女声）", "volcengine:multi_male_taocheng_v3_uranus_bigtts（豆包 3.0 小天 · 中文首选男声）", "volcengine:multi_female_xiaohe_taiwan_v3_uranus_bigtts（豆包 3.0 小何 · 清新柔和女声）", "volcengine:multi_male_m191_v3_uranus_bigtts（豆包 3.0 云舟 · 沉稳科技男声）", "gemini:Kore（Gemini 3.8 · Global Multilingual Female）", "gemini:Puck（Gemini 3.8 · Global Multilingual Male）", "openai:nova（ChatGPT gpt-audio-mini · Global Multilingual Female）", "openai:onyx（ChatGPT gpt-audio-mini · Global Multilingual Male）", "clone:qwen3-1.7b（Qwen3 原声克隆 · 需 T4/L4 GPU · ¥0 无限次）"]

TARGET_LANGUAGE = "zh-CN"  #@param ["zh-CN", "zh-TW", "en-US", "ja-JP", "ko-KR", "es-ES", "fr-FR", "de-DE", "pt-BR", "ru-RU", "it-IT", "ar-SA", "hi-IN", "vi-VN", "id-ID"]
FORCE_ASR = False  #@param {type:"boolean"}

# ======================== 3. 输出选项（默认适配 iPad Infuse Pro） ========================
OUTPUT_MP4 = True  #@param {type:"boolean"}
OUTPUT_MP3 = False  #@param {type:"boolean"}
BURN_SUBTITLES = False  #@param {type:"boolean"}
ORIGINAL_VOLUME = 0.12  #@param {type:"slider", min:0.0, max:0.5, step:0.02}
DRIVE_OUTPUT_FOLDER = "EarSub"  #@param {type:"string"}
AUTO_DISCONNECT_WHEN_DONE = True  #@param {type:"boolean"}

# 解析配置
TRANSLATOR_SPEC = TRANSLATOR.split("（", 1)[0].strip()
VOICE_SPEC = VOICE_CHOICE.split("（", 1)[0].strip()
VARIANT_LABEL = VOICE_CHOICE.split("（", 1)[1].split("·", 1)[0].strip() if "（" in VOICE_CHOICE else "EarSub"

ALL_URLS = []
if VIDEO_URL.strip():
    ALL_URLS.append(VIDEO_URL.strip())
for raw_line in BATCH_VIDEO_URLS.splitlines():
    u = raw_line.strip()
    if u and not u.startswith("#"):
        ALL_URLS.append(u)

# 从 Colab 左侧 🔑 Secrets 自动读取密钥（兼容常见别名）
def _read_secret(*aliases):
    for name in aliases:
        try:
            from google.colab import userdata
            val = userdata.get(name)
            if val and str(val).strip():
                return str(val).strip(), name
        except Exception:
            pass
        env_val = os.environ.get(name, "").strip()
        if env_val:
            return env_val, name
    return "", ""

DETECTED_KEYS = []
for canon, aliases in [
    ("OPENAI_API_KEY", ("OPENAI_API_KEY",)),
    ("GEMINI_API_KEY", ("GEMINI_API_KEY", "GOOGLE_API_KEY")),
    ("VOLC_API_KEY", ("VOLC_API_KEY", "VOLCENGINE_API_KEY", "DOUBAO_API_KEY")),
    ("VOLC_APP_ID", ("VOLC_APP_ID",)),
    ("VOLC_ACCESS_TOKEN", ("VOLC_ACCESS_TOKEN",)),
    ("DASHSCOPE_API_KEY", ("DASHSCOPE_API_KEY", "QWEN_API_KEY")),
    ("DEEPSEEK_API_KEY", ("DEEPSEEK_API_KEY",)),
    ("CLAUDE_API_KEY", ("CLAUDE_API_KEY", "ANTHROPIC_API_KEY")),
]:
    val, matched = _read_secret(*aliases)
    if val:
        os.environ[canon] = val
        DETECTED_KEYS.append(f"{canon} (via {matched})")

print(f"✅ 待处理视频：{len(ALL_URLS)} 条 | 翻译：{TRANSLATOR_SPEC} | 配音：{VOICE_SPEC}")
print("🔑 已加载密钥：", ", ".join(DETECTED_KEYS) if DETECTED_KEYS else "无（仅可使用免费机翻 + Edge 免费语音）")
'''

    cell2_setup = r'''#@title 2️⃣ 挂载 Google Drive & 按需安装极速依赖（跳过无关大包省 60 秒）
import os, subprocess, sys

from google.colab import drive
drive.mount("/content/drive")

OUT_DIR = f"/content/drive/MyDrive/{DRIVE_OUTPUT_FOLDER}"
os.makedirs(OUT_DIR, exist_ok=True)

has_gpu = subprocess.run(["nvidia-smi"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
print(f"🖥️ 运行时：{'GPU 已就绪' if has_gpu else 'CPU 模式'} | 输出目录：{OUT_DIR}")

pkgs = ["yt-dlp", "requests", "soundfile", "numpy"]
if VOICE_SPEC.startswith("edge:"):
    pkgs.append("edge-tts")
if has_gpu:
    pkgs += ["faster-whisper", "nvidia-cublas-cu12", "nvidia-cudnn-cu12"]
if VOICE_SPEC.startswith("clone:"):
    pkgs += ["transformers", "accelerate", "qwen-tts"]

print("📦 按需安装依赖：", ", ".join(pkgs))
subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "-U", *pkgs])

if BURN_SUBTITLES:
    subprocess.run(["apt-get", "-qq", "update"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["apt-get", "-qq", "install", "-y", "fonts-noto-cjk"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

print("✅ 云端环境已就绪！")
'''

    cell3_engine = (
        "#@title 3️⃣ 写入最新 EarSub 云端高速引擎（6 大优化版，折叠无需修改）\n"
        "%%writefile /content/remote_dub_job.py\n"
        + engine_code
    )

    cell4_run = r'''#@title 4️⃣ 🚀 开始云端制作（完成后/出错均自动断开释放算力）
import os, subprocess, sys, time

QUEUE_FILE = os.path.join(OUT_DIR, "queue.txt")
run_urls = list(ALL_URLS)
if not run_urls and os.path.exists(QUEUE_FILE):
    with open(QUEUE_FILE, "r", encoding="utf-8") as f:
        run_urls = [l.strip() for l in f if l.strip() and not l.strip().startswith("#")]
    if run_urls:
        print(f"📋 已从 {QUEUE_FILE} 自动加载 {len(run_urls)} 条链接")

if not run_urls:
    print("⚠️ 还没有粘贴视频链接！请回到第 1 格填写 VIDEO_URL 后重新运行。")
else:
    cmd = [
        sys.executable, "/content/remote_dub_job.py",
        "--translator", TRANSLATOR_SPEC,
        "--variant", f"{VARIANT_LABEL}={VOICE_SPEC}",
        "--target-lang", TARGET_LANGUAGE,
        "--out-dir", OUT_DIR,
        "--original-volume", str(ORIGINAL_VOLUME),
    ]
    for u in run_urls:
        cmd += ["--url", u]
    if FORCE_ASR:
        cmd.append("--force-asr")
    if not OUTPUT_MP4:
        cmd.append("--no-mp4")
    if OUTPUT_MP3:
        cmd.append("--output-mp3")
    if BURN_SUBTITLES:
        cmd.append("--burn-subtitles")

    # 预加载 pip 安装的 CUDA cuBLAS/cuDNN 库以解锁 C++ INT8 faster-whisper 极速听写
    env = os.environ.copy()
    ld_paths = []
    for sp in sys.path:
        for sub in ("nvidia/cublas/lib", "nvidia/cudnn/lib"):
            cand = os.path.join(sp, sub)
            if os.path.isdir(cand):
                ld_paths.append(cand)
    if ld_paths:
        env["LD_LIBRARY_PATH"] = ":".join(ld_paths + ([env["LD_LIBRARY_PATH"]] if env.get("LD_LIBRARY_PATH") else []))

    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env, bufsize=1)
        for line in proc.stdout:
            print(line, end="", flush=True)
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"remote_dub_job.py exited with code {rc}")
        print(f"\n🎉 全部完成！成品已保存至 Google Drive / {DRIVE_OUTPUT_FOLDER}/")
    finally:
        if AUTO_DISCONNECT_WHEN_DONE:
            print("🛡️ 等待 8 秒确保 Google Drive 同步落盘，随后自动释放虚拟机停表...")
            time.sleep(8)
            try:
                from google.colab import runtime
                runtime.unassign()
            except Exception:
                print("ℹ️ 请手动点击右上角「断开连接并删除运行时」以停止计费。")
'''

    notebook = {
        "nbformat": 4,
        "nbformat_minor": 0,
        "metadata": {
            "colab": {
                "provenance": [],
                "gpuType": "T4",
                "collapsed_sections": [],
            },
            "kernelspec": {
                "name": "python3",
                "display_name": "Python 3",
            },
            "language_info": {
                "name": "python",
            },
            "accelerator": "GPU",
        },
        "cells": [
            make_markdown_cell(cell0_md),
            make_code_cell(cell1_form, collapsed=True),
            make_code_cell(cell2_setup, collapsed=True),
            make_code_cell(cell3_engine, collapsed=True),
            make_code_cell(cell4_run, collapsed=True),
        ],
    }

    OUT_NB_PATH.write_text(json.dumps(notebook, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"✅ Synced {OUT_NB_PATH} ({OUT_NB_PATH.stat().st_size:,} bytes, 5 cells) from {ENGINE_PATH.name}")


if __name__ == "__main__":
    main()
