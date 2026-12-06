#!/usr/bin/env python3
"""
EarSub Local-to-Colab CLI Orchestrator (macOS).

Smart ultra-fast, ultra-low-CU pipeline:
- Auto-selects cheapest sufficient Colab tier (--gpu auto):
    * Video already has subtitles & no GPU clone -> Colab CPU (~0.07 CU/hr, 2s boot!)
    * Needs Whisper ASR or Qwen3 GPU clone      -> T4 -> L4 -> G4 -> A100
- If rclone [gdrive] is configured (~/.config/rclone/rclone.conf):
    * Colab uploads full MP4 straight to Google Drive/EarSub/ over Google's 10Gbps fiber (~3s!)
- Otherwise (default zero-extra-setup mode):
    * Mac downloads original video in parallel while Colab runs
    * Colab downloads audio-only (~15MB, 2s), computes ASR + translate + TTS + zero-overlap mix,
      and returns ONLY the tiny ~18MB mixed .m4a + ~20KB .srt (~5s download!)
    * IMMEDIATELY runs `colab stop` BEFORE local remux & Google Drive upload (0.00 CU during upload!)
    * Mac remuxes video + dubbed audio + Apple-default Chinese soft subtitles in <1s,
      then uploads to Google Drive/EarSub/ via local `gdrive` CLI!
"""

import argparse
import concurrent.futures
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

COLAB_BIN = os.environ.get("COLAB_BIN") or shutil.which("colab") or os.path.expanduser("~/.local/bin/colab")
YTDLP_BIN = os.environ.get("YTDLP_BIN") or shutil.which("yt-dlp") or os.path.expanduser("~/.local/bin/yt-dlp")
RCLONE_BIN = os.environ.get("RCLONE_BIN") or shutil.which("rclone") or os.path.expanduser("~/.local/bin/rclone")
GDRIVE_EARSUB_FOLDER_ID = os.environ.get("EARSUB_GDRIVE_FOLDER_ID", "").strip()
WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
API_KEYS_TXT = Path(
    os.environ.get("EARSUB_API_KEYS_FILE") or (WORKSPACE_ROOT.parent / "api_keys.txt")
)
STUDIO_SETTINGS_JSON = Path.home() / ".earsub-studio" / "settings.json"
RCLONE_CONF = Path.home() / ".config" / "rclone" / "rclone.conf"
REMOTE_SCRIPT_LOCAL = Path(__file__).resolve().parent / "remote_dub_job.py"


def find_local_ffmpeg() -> str:
    cand = WORKSPACE_ROOT / "node_modules" / ".pnpm"
    if cand.exists():
        for p in cand.glob("ffmpeg-static@*/node_modules/ffmpeg-static/ffmpeg"):
            if p.is_file():
                return str(p)
    found = shutil.which("ffmpeg")
    if found:
        return found
    raise RuntimeError("Local ffmpeg not found!")


def load_local_secrets() -> dict:
    secrets = {}
    if API_KEYS_TXT.exists():
        for raw in API_KEYS_TXT.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k, v = k.strip(), v.strip().strip('"').strip("'")
            if k and v:
                secrets[k] = v

    if STUDIO_SETTINGS_JSON.exists():
        try:
            s = json.loads(STUDIO_SETTINGS_JSON.read_text(encoding="utf-8"))
            llm = s.get("llm") or {}
            preset = (llm.get("presetId") or "").lower()
            llm_key = (llm.get("apiKey") or "").strip()
            if llm_key:
                if preset == "openai":
                    secrets.setdefault("OPENAI_API_KEY", llm_key)
                elif preset == "gemini":
                    secrets.setdefault("GEMINI_API_KEY", llm_key)
                elif preset == "claude":
                    secrets.setdefault("CLAUDE_API_KEY", llm_key)
                elif preset == "deepseek":
                    secrets.setdefault("DEEPSEEK_API_KEY", llm_key)

            volc = s.get("volcengine") or {}
            if (volc.get("apiKey") or "").strip():
                secrets.setdefault("VOLC_API_KEY", volc["apiKey"].strip())
            if (volc.get("appId") or "").strip():
                secrets.setdefault("VOLC_APP_ID", volc["appId"].strip())
            if (volc.get("accessToken") or "").strip():
                secrets.setdefault("VOLC_ACCESS_TOKEN", volc["accessToken"].strip())
            if (volc.get("resourceId") or "").strip():
                secrets.setdefault("VOLC_RESOURCE_ID", volc["resourceId"].strip())

            oai_tts = s.get("openaiTts") or {}
            if (oai_tts.get("apiKey") or "").strip():
                secrets.setdefault("OPENAI_API_KEY", oai_tts["apiKey"].strip())

            gem_tts = s.get("geminiTts") or {}
            if (gem_tts.get("apiKey") or "").strip():
                secrets.setdefault("GEMINI_API_KEY", gem_tts["apiKey"].strip())
        except Exception as e:
            print(f"⚠️ 读取 Studio settings 失败：{e}", flush=True)

    return secrets


def run_colab_exec_with_watchdog(session: str, code: str, idle_timeout_sec: int = 300) -> None:
    """
    Run `colab exec` with live streaming + WebSocket disconnect/hang watchdog.
    Prevents google-colab-cli's background WS thread from hanging after `Connection was lost.`!
    Automatically retries once on transient startup WebSocket drop.
    """
    env = os.environ.copy()
    env["PATH"] = f"{os.path.expanduser('~/.local/bin')}:{env.get('PATH', '')}"

    for attempt in range(2):
        proc = subprocess.Popen(
            [COLAB_BIN, "exec", "-s", session, "--timeout", "0"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            env=env,
        )
        assert proc.stdin is not None and proc.stdout is not None
        try:
            proc.stdin.write(code)
            proc.stdin.close()
        except Exception:
            pass

        conn_lost = False
        job_failed = False
        import select
        last_activity = time.monotonic()

        while True:
            ready, _, _ = select.select([proc.stdout], [], [], 2.0)
            if ready:
                line = proc.stdout.readline()
                if not line:
                    break
                last_activity = time.monotonic()
                print(line, end="", flush=True)
                if "RuntimeError: Connection was lost." in line:
                    conn_lost = True
                    break
                if "RuntimeError: remote_dub_job exited with code" in line:
                    job_failed = True
            else:
                if proc.poll() is not None:
                    # Drain any remaining buffered lines
                    for rem in proc.stdout:
                        print(rem, end="", flush=True)
                    break
                if time.monotonic() - last_activity > idle_timeout_sec:
                    print(f"\n⚠️ colab exec 超过 {idle_timeout_sec}s 无输出，主动终止防止卡死！", flush=True)
                    conn_lost = True
                    break

        if conn_lost:
            try:
                proc.terminate()
                proc.wait(timeout=4)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
            if attempt == 0:
                print("🔄 检测到 Colab WebSocket 瞬断，3 秒后自动重连执行...", flush=True)
                time.sleep(3)
                continue
            raise RuntimeError("Colab WebSocket 连接中断，已触发安全关机。")

        rc = proc.wait(timeout=30)
        if rc != 0 or job_failed:
            raise RuntimeError(f"colab exec 失败 (exit {rc})")
        return


def run_cmd(cmd: list, check: bool = True, capture: bool = False, timeout: int = None, input_text: str = None):
    env = os.environ.copy()
    env["PATH"] = f"{os.path.expanduser('~/.local/bin')}:{env.get('PATH', '')}"
    return subprocess.run(
        cmd,
        check=check,
        text=True,
        capture_output=capture,
        timeout=timeout,
        input=input_text,
        env=env,
    )


def probe_video_has_subs(url: str) -> bool:
    ytdlp = YTDLP_BIN if os.path.exists(YTDLP_BIN) else (shutil.which("yt-dlp") or "yt-dlp")
    try:
        res = run_cmd([ytdlp, "--no-playlist", "--dump-single-json", "--skip-download", url], check=False, capture=True, timeout=20)
        if res.returncode == 0 and res.stdout.strip():
            d = json.loads(res.stdout)
            subs = list((d.get("subtitles") or {}).keys()) + list((d.get("automatic_captions") or {}).keys())
            return len(subs) > 0
    except Exception:
        pass
    return False


def download_local_video(url: str, dest_dir: Path, ffmpeg_path: str) -> Path:
    ytdlp = YTDLP_BIN if os.path.exists(YTDLP_BIN) else (shutil.which("yt-dlp") or "yt-dlp")
    dest_dir.mkdir(parents=True, exist_ok=True)
    for f in dest_dir.glob("source.*"):
        if f.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov") and f.stat().st_size > 10000:
            print(f"♻️ [本机并行] 复用已下载原视频：{f.name}", flush=True)
            return f
    print("⬇️ [本机并行] 后台同步下载 1080p 原视频（0 CU，与 Colab 同时进行）...", flush=True)
    t0 = time.monotonic()
    cmd = [
        ytdlp, "--no-playlist",
        "--ffmpeg-location", os.path.dirname(ffmpeg_path),
        "-f", "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
        "--merge-output-format", "mp4",
        "-o", str(dest_dir / "source.%(ext)s"),
        url,
    ]
    run_cmd(cmd, check=True, capture=True)
    for f in dest_dir.glob("source.*"):
        if f.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov"):
            mb = f.stat().st_size / (1024 * 1024)
            print(f"✅ [本机并行] 原视频已就绪：{mb:.1f} MB（耗时 {time.monotonic() - t0:.1f}s）", flush=True)
            return f
    raise RuntimeError("Local video download produced no media file.")


def remux_local_mp4(ffmpeg_path: str, video_path: Path, audio_m4a: Path, srt_path: Path, out_mp4: Path, burn_subtitles: bool = False):
    t0 = time.monotonic()
    if burn_subtitles:
        style = "FontName=PingFang SC,FontSize=24,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H90000000,BorderStyle=4,Outline=1,Shadow=0,MarginV=24"
        cmd = [
            ffmpeg_path, "-y", "-i", str(video_path), "-i", str(audio_m4a),
            "-vf", f"subtitles={srt_path.name}:force_style='{style}'",
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "h264_videotoolbox", "-b:v", "4500k",
            "-c:a", "copy", "-movflags", "+faststart", str(out_mp4),
        ]
        subprocess.run(cmd, cwd=str(srt_path.parent), check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        cmd = [
            ffmpeg_path, "-y", "-i", str(video_path), "-i", str(audio_m4a), "-i", str(srt_path),
            "-map", "0:v:0", "-map", "1:a:0", "-map", "2:0",
            "-c:v", "copy", "-c:a", "copy",
            "-c:s", "mov_text", "-disposition:s:0", "default+forced",
            "-metadata:s:s:0", "language=zho", "-metadata:s:s:0", "title=中文",
            "-movflags", "+faststart", str(out_mp4),
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    mb = out_mp4.stat().st_size / (1024 * 1024)
    print(f"🎞️ [本机瞬时封装] {out_mp4.name} ({mb:.1f} MB，耗时 {time.monotonic() - t0:.1f}s)", flush=True)


def main():
    p = argparse.ArgumentParser(description="Run EarSub dubbing on Google Colab via colab-cli")
    p.add_argument("--gpu", default="auto", help="auto (CPU when subs+cloud TTS, else T4,L4,G4,A100) or explicit e.g. T4,L4,A100 or NONE")
    p.add_argument("--session", default="earsub", help="Colab session name")
    p.add_argument("--url", action="append", required=True, help="Video URL (repeatable)")
    p.add_argument("--translator", default="openai:gpt-6-luna")
    p.add_argument("--variant", action="append", required=True)
    p.add_argument("--target-lang", default="zh-CN")
    p.add_argument("--original-volume", type=float, default=0.12)
    p.add_argument("--force-asr", action="store_true")
    p.add_argument("--no-mp4", action="store_true", help="Skip MP4 output (e.g. MP3-only job)")
    p.add_argument("--output-mp3", action="store_true")
    p.add_argument("--burn-subtitles", action="store_true")
    p.add_argument("--full-mp4-remote", action="store_true", help="Mux full MP4 on Colab instead of fast audio-only return")
    p.add_argument("--rclone-gdrive-dir", default="gdrive:EarSub", help="rclone target dir for 3-second Colab datacenter direct upload")
    p.add_argument("--suffix", default="", help="Optional bracketed filename suffix e.g. '段落连读'")
    p.add_argument("--manifest-out", default="", help="Optional local path to save last_run_manifest.json")
    p.add_argument("--pull-local", action="store_true", help="Also download final media files back to local Mac even when rclone direct upload succeeds")
    p.add_argument("--sync-icloud", action="store_true", help="Also copy final output to local iCloud Drive/EarSub (OFF by default)")
    p.add_argument("--skip-gdrive", action="store_true", help="Skip Google Drive upload")
    p.add_argument("--keep", action="store_true", help="Keep Colab session alive after finish")
    args = p.parse_args()

    t_all = time.monotonic()
    secrets = load_local_secrets()
    loaded_names = [k for k in ("OPENAI_API_KEY", "GEMINI_API_KEY", "VOLC_API_KEY", "CLAUDE_API_KEY", "DEEPSEEK_API_KEY") if secrets.get(k)]
    print(f"🔑 本机已就绪密钥：{', '.join(loaded_names) or '(无)'}", flush=True)

    rclone_conf_text = ""
    if RCLONE_CONF.exists():
        raw_rc = RCLONE_CONF.read_text(encoding="utf-8", errors="ignore").strip()
        if "[gdrive]" in raw_rc:
            rclone_conf_text = raw_rc

    use_rclone_direct = bool(rclone_conf_text) and (not args.skip_gdrive) and bool(args.rclone_gdrive_dir.strip())
    use_audio_only_return = (not use_rclone_direct) and (not args.full_mp4_remote) and (not args.no_mp4) and len(args.url) == 1
    ffmpeg_path = find_local_ffmpeg() if use_audio_only_return else ""

    if use_rclone_direct:
        print(f"⚡ 已检测到 rclone [gdrive] 授权 → 启用 Google 机房 3 秒内网直传（目标：{args.rclone_gdrive_dir}，零本机回传！）", flush=True)
    elif use_audio_only_return:
        print("⚡ 启用纯音频回传 + 本机并行下载模式（未配置 rclone 时最省时方案）", flush=True)

    # Smart auto GPU selection (cheapest sufficient tier!)
    needs_clone = any("clone:" in v for v in args.variant)
    if args.gpu.lower() == "auto":
        if not needs_clone and not args.force_asr and all(probe_video_has_subs(u) for u in args.url):
            gpu_candidates = ["NONE"]
            print("💡 检测到视频自带原字幕且无需本地克隆 → 自动选用超省算力 Colab CPU（~0.07 CU/小时）！", flush=True)
        else:
            gpu_candidates = ["T4", "L4", "G4", "A100"]
            print("💡 需要 GPU 听写或声音克隆 → 按最省算力顺序申请：T4 → L4 → G4 → A100", flush=True)
    else:
        gpu_candidates = [g.strip().upper() for g in args.gpu.split(",") if g.strip()]

    u_before = run_cmd([COLAB_BIN, "usage"], check=False, capture=True)
    print(f"📊 启动前算力状态：\n{(u_before.stdout or '').strip()}", flush=True)

    # Start local 1080p video download IN PARALLEL with Colab only when audio-only-return is active
    local_stage = Path.home() / ".earsub-studio" / "colab-outputs"
    local_stage.mkdir(parents=True, exist_ok=True)
    local_video_future = None
    local_dl_pool = None
    if use_audio_only_return:
        import hashlib
        uhash = hashlib.sha256(args.url[0].encode("utf-8")).hexdigest()[:12]
        local_dl_pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
        local_video_future = local_dl_pool.submit(download_local_video, args.url[0], local_stage / f"src_{uhash}", ffmpeg_path)

    session_created = False
    chosen_gpu = None
    downloaded_manifest = None
    downloaded_files_map = {}

    # ===================== PHASE 1: COLAB COMPUTE (STRICTLY INSIDE try..finally colab stop) =====================
    try:
        for gpu_try in gpu_candidates:
            new_cmd = [COLAB_BIN, "new", "-s", args.session]
            if gpu_try != "NONE":
                new_cmd += ["--gpu", gpu_try]
            label = "CPU" if gpu_try == "NONE" else f"{gpu_try} GPU"
            print(f"🚀 正在申请 Google Colab {label}（会话 {args.session}）...", flush=True)
            env_try = os.environ.copy()
            env_try["PATH"] = f"{os.path.expanduser('~/.local/bin')}:{env_try.get('PATH', '')}"
            env_try["COLAB_CLI_ASSIGN_RETRIES"] = "1"
            env_try["COLAB_CLI_RETRY_BACKOFF"] = "3"
            res = subprocess.run(new_cmd, text=True, env=env_try)
            if res.returncode == 0:
                session_created = True
                chosen_gpu = label
                print(f"✅ 成功分配到 Google Colab {chosen_gpu}！", flush=True)
                break
            print(f"⚠️ {label} 暂不可用，自动尝试下一档...", flush=True)
        if not session_created:
            raise RuntimeError(f"所有候选算力 ({', '.join(gpu_candidates)}) 暂时都无空闲库存。")

        # Install minimal needed packages via uv
        pkgs = ["yt-dlp", "edge-tts", "soundfile", "requests"]
        if chosen_gpu != "CPU" or args.force_asr:
            pkgs += ["faster-whisper", "nvidia-cublas-cu12", "nvidia-cudnn-cu12"]
        if needs_clone:
            pkgs += ["qwen-tts", "transformers", "accelerate"]
        print(f"📦 在云端安装依赖：{', '.join(pkgs)} ...", flush=True)
        run_cmd([COLAB_BIN, "install", "-s", args.session, *pkgs], check=True)

        print("⬆️ 上传云端配音引擎 remote_dub_job.py ...", flush=True)
        run_cmd([COLAB_BIN, "upload", "-s", args.session, str(REMOTE_SCRIPT_LOCAL), "/content/remote_dub_job.py"], check=True)

        cli_argv = [
            "python3", "-u", "/content/remote_dub_job.py",
            "--translator", args.translator,
            "--target-lang", args.target_lang,
            "--original-volume", str(args.original_volume),
            "--out-dir", "/content/earsub_out",
        ]
        for u in args.url:
            cli_argv += ["--url", u]
        for v in args.variant:
            cli_argv += ["--variant", v]
        if args.force_asr:
            cli_argv.append("--force-asr")
        if args.no_mp4:
            cli_argv.append("--no-mp4")
        if args.output_mp3:
            cli_argv.append("--output-mp3")
        if args.burn_subtitles:
            cli_argv.append("--burn-subtitles")
        if use_audio_only_return:
            cli_argv.append("--audio-only-return")
        if use_rclone_direct:
            cli_argv += ["--rclone-gdrive-dir", args.rclone_gdrive_dir]
        if args.suffix:
            cli_argv += ["--suffix", args.suffix]

        inject_env = {
            k: secrets[k]
            for k in ("OPENAI_API_KEY", "GEMINI_API_KEY", "VOLC_API_KEY", "VOLC_APP_ID", "VOLC_ACCESS_TOKEN", "VOLC_RESOURCE_ID", "CLAUDE_API_KEY", "DEEPSEEK_API_KEY")
            if secrets.get(k)
        }
        if use_rclone_direct:
            inject_env["RCLONE_GDRIVE_CONF"] = rclone_conf_text

        remote_exec_code = f"""
import glob, os, site, subprocess
env = os.environ.copy()
env.update({json.dumps(inject_env)})
lib_dirs = []
for sp in site.getsitepackages():
    lib_dirs += glob.glob(os.path.join(sp, "nvidia", "*", "lib"))
if lib_dirs:
    env["LD_LIBRARY_PATH"] = ":".join(lib_dirs) + ":" + env.get("LD_LIBRARY_PATH", "")
proc = subprocess.Popen({json.dumps(cli_argv)}, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
for line in proc.stdout:
    print(line, end="", flush=True)
rc = proc.wait()
if rc != 0:
    raise RuntimeError(f"remote_dub_job exited with code {{rc}}")
"""
        print("🎬 开始在 Google Colab 云端执行配音流水线（实时日志如下）...", flush=True)
        run_colab_exec_with_watchdog(args.session, remote_exec_code, idle_timeout_sec=300)

        # Pull tiny manifest (~500 bytes) first!
        manifest_local = Path(args.manifest_out) if args.manifest_out else (local_stage / "last_run_manifest.json")
        manifest_local.parent.mkdir(parents=True, exist_ok=True)
        run_cmd([COLAB_BIN, "download", "-s", args.session, "/content/earsub_out/last_run_manifest.json", str(manifest_local)], check=True)
        downloaded_manifest = json.loads(manifest_local.read_text(encoding="utf-8"))

        rclone_uploaded = set(downloaded_manifest.get("rcloneUploaded") or [])
        need_local_pull = (not rclone_uploaded) or args.sync_icloud or args.pull_local or args.skip_gdrive

        if need_local_pull:
            pull_dir = manifest_local.parent if args.manifest_out else local_stage
            for remote_file in downloaded_manifest.get("files", []):
                fname = os.path.basename(remote_file)
                dst_local = pull_dir / fname
                t_dl = time.monotonic()
                print(f"⬇️ 从 Colab 拉回本地：{fname} ...", flush=True)
                run_cmd([COLAB_BIN, "download", "-s", args.session, remote_file, str(dst_local)], check=True)
                mb = dst_local.stat().st_size / (1024 * 1024)
                print(f"   ✅ 已拉回 ({mb:.1f} MB，耗时 {time.monotonic() - t_dl:.1f}s)", flush=True)
                downloaded_files_map[remote_file] = dst_local
        else:
            print(f"🚀 已由 Colab 机房直传 Google Drive（{len(rclone_uploaded)} 个文件），跳过本机大文件回传，准备秒关机！", flush=True)

    finally:
        # STOP COLAB IMMEDIATELY (0.00 CU leaked!)
        if session_created and not args.keep:
            print(f"🛡️ 立即关机释放 Colab 会话 {args.session}（不浪费一秒算力！）...", flush=True)
            run_cmd([COLAB_BIN, "stop", "-s", args.session], check=False, timeout=30)
        u_after = run_cmd([COLAB_BIN, "usage"], check=False, capture=True, timeout=20)
        print(f"📊 Colab 关机后算力状态：\n{(u_after.stdout or '').strip()}", flush=True)

    # ===================== PHASE 2: OPTIONAL LOCAL REMUX & SYNC (0.00 CU!) =====================
    final_local_files = []
    rclone_uploaded_names = set((downloaded_manifest or {}).get("rcloneUploaded") or [])
    if downloaded_manifest:
        if downloaded_manifest.get("audioOnlyReturn") and local_video_future is not None:
            local_video_path = local_video_future.result()
            out_base_dir = Path(args.manifest_out).parent if args.manifest_out else local_stage
            for var_item in downloaded_manifest.get("variants", []):
                audio_local = downloaded_files_map.get(var_item["audioFile"])
                srt_local = downloaded_files_map.get(var_item["srtFile"])
                if not audio_local or not srt_local:
                    continue
                out_mp4 = out_base_dir / f"{var_item['fileBase']}.mp4"
                remux_local_mp4(ffmpeg_path, local_video_path, audio_local, srt_local, out_mp4, burn_subtitles=args.burn_subtitles)
                final_local_files.append(out_mp4)
        else:
            for p_local in downloaded_files_map.values():
                if p_local.suffix.lower() in (".mp4", ".mp3"):
                    final_local_files.append(p_local)

    if local_dl_pool is not None:
        local_dl_pool.shutdown(wait=False)

    # Copy to iCloud Drive ONLY if explicitly requested via --sync-icloud
    if args.sync_icloud and final_local_files:
        icloud_dir = Path.home() / "Library" / "Mobile Documents" / "com~apple~CloudDocs" / "EarSub"
        if icloud_dir.exists():
            for fp in final_local_files:
                dst_ic = icloud_dir / fp.name
                shutil.copy2(fp, dst_ic)
                print(f"☁️ 已同步至 iCloud Drive/EarSub/{fp.name}", flush=True)

    # Upload to Google Drive ONLY for files NOT already uploaded directly from Colab via rclone!
    if not args.skip_gdrive:
        remaining_to_upload = [fp for fp in final_local_files if fp.name not in rclone_uploaded_names]
        rclone_local = RCLONE_BIN if os.path.exists(RCLONE_BIN) else shutil.which("rclone")
        for fp in remaining_to_upload:
            t_up = time.monotonic()
            print(f"☁️ 正在从本机上传到 Google Drive/EarSub/{fp.name}（Colab 已关机，不扣任何算力）...", flush=True)
            if rclone_local and rclone_conf_text:
                run_cmd([rclone_local, "copy", str(fp), args.rclone_gdrive_dir, "--drive-chunk-size", "64M"], check=True)
                print(f"   ✅ rclone 上传完成（耗时 {time.monotonic() - t_up:.1f}s）", flush=True)
            else:
                up_cmd = ["gdrive", "mutate", "upload", str(fp)]
                if GDRIVE_EARSUB_FOLDER_ID:
                    up_cmd += ["--parent", GDRIVE_EARSUB_FOLDER_ID]
                res_up = run_cmd(up_cmd, check=True, capture=True)
                print(f"   ✅ {(res_up.stdout or '').strip()}（上传耗时 {time.monotonic() - t_up:.1f}s）", flush=True)

    if rclone_uploaded_names:
        print(f"☁️ 已直传 Google Drive/EarSub/：{', '.join(sorted(rclone_uploaded_names))}", flush=True)

    print(f"\n🏁 全流程圆满完成！总耗时 {time.monotonic() - t_all:.1f} 秒。", flush=True)


if __name__ == "__main__":
    main()
