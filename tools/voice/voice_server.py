#!/usr/bin/env python3
"""故事朗读的声音克隆参考服务（单文件，默认只依赖标准库）。

它实现 App「声音训练页 · 声音克隆」需要的四个接口：

    GET    /health              服务状态（不需要令牌）
    POST   /voices              登记一个声音：{name, text, audioBase64, mime, durationMs}
    POST   /tts                 合成一段话：{voiceId, text} → {audioBase64, mime}
    DELETE /voices/<voiceId>    移除一个声音

除 /health 外都要求 `Authorization: Bearer <token>`（启动时 --token，不传会自动生成一个）。

两个引擎：
    --engine mock        不依赖任何模型：按字数生成一段可播放的提示音，
                         用来核对协议、跨域、令牌和前端播放链路；不做真正的声音克隆。
    --engine cosyvoice2  CosyVoice2 零样本克隆（需要按 CosyVoice 官方说明装好环境并下载模型）。
                         「登记」只是保存参考录音与示范稿文本，合成时现场推理。

正式跑 CosyVoice2 前先装它的依赖（不在本仓库）：
    https://github.com/FunAudioLLM/CosyVoice
    需要 ffmpeg 用来把浏览器录的 webm / 手机录的 m4a 转成 wav；没有 ffmpeg 时只收 wav。

本服务只该跑在你自己的电脑或家里的服务器上，监听局域网地址；不要把令牌发给别人，
也不要把这个端口直接暴露到公网（需要时请套一层 HTTPS 反代）。
"""
from __future__ import annotations

import argparse
import base64
import binascii
import hmac
import io
import json
import math
import os
import re
import secrets
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

MAX_BODY = 40 * 1024 * 1024          # 整个 JSON 请求上限（录音 base64 大约 30MB 以内）
MAX_AUDIO_BYTES = 30 * 1024 * 1024    # 单段录音解码后的上限
MAX_TEXT_CHARS = 600                  # 单次合成上限：App 每段故事 ≤ 60 字，留足余量
MAX_NAME_CHARS = 40
MAX_VOICES = 50
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


class VoiceError(Exception):
    """带 HTTP 状态码的业务错误；message 会原样回到前端展示。"""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


# --------------------------------------------------------------------------- #
#  音频小工具
# --------------------------------------------------------------------------- #

def _is_riff_wav(path: str) -> bool:
    try:
        with open(path, "rb") as f:
            head = f.read(12)
        return head[:4] == b"RIFF" and head[8:12] == b"WAVE"
    except OSError:
        return False


def _wav_seconds(wav_bytes: bytes) -> float:
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as w:
            rate = w.getframerate()
            return round(w.getnframes() / float(rate), 2) if rate else 0.0
    except Exception:
        return 0.0


def _decode_audio(data: dict) -> bytes:
    raw = data.get("audioBase64")
    if not isinstance(raw, str) or not raw.strip():
        raise VoiceError("没有收到录音（audioBase64 为空）")
    raw = re.sub(r"\s+", "", raw)
    try:
        blob = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        raise VoiceError("录音不是合法的 base64 数据")
    if len(blob) < 256:
        raise VoiceError("录音太短或没有内容，请把示范稿读完再提交")
    if len(blob) > MAX_AUDIO_BYTES:
        raise VoiceError("录音太大了（解码后超过 30 MB），请录短一点", 413)
    return blob


def _mock_wav(voice_id: str, text: str) -> bytes:
    """生成一段 16kHz 单声道 16bit 的提示音：音高随 voiceId 变，时长随字数变。

    只用于验证「登记 → 合成 → 播放」整条链路；听起来是嘀嘀声，不是人声。
    """
    sr = 16000
    n = max(1, len(text or ""))
    dur = min(2.4, max(0.6, 0.045 * n))
    seed = sum(ord(c) for c in (voice_id or "v"))
    base = 165 + (seed * 37) % 150
    total = int(sr * dur)
    step = int(sr * 0.16)
    pcm = bytearray()
    for i in range(total):
        seg = i // step
        t = (i % step) / float(step)
        freq = base * (1.0 + 0.12 * (((seg * 7) % 5) - 2) / 2.0) * (1.0 + 0.06 * t)
        env = min(1.0, t * 12.0) * min(1.0, (1.0 - t) * 10.0)
        if seg % 4 == 3 and t > 0.55:
            env *= 0.0  # 每四拍留一个小停顿，听起来像句子
        val = math.sin(2.0 * math.pi * freq * i / sr) * 0.28 * env
        pcm += struct.pack("<h", int(max(-1.0, min(1.0, val)) * 32767))
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(bytes(pcm))
    return out.getvalue()


# --------------------------------------------------------------------------- #
#  引擎
# --------------------------------------------------------------------------- #

class MockEngine:
    name = "mock"
    detail = "模拟引擎：只用于核对协议与前端播放，不做真正的声音克隆"

    def status(self) -> tuple[bool, str]:
        return True, self.detail

    def enroll(self, voice_id: str, raw_path: str, mime: str, text: str, voices_dir: str) -> None:
        # mock 不需要保存参考音频：合成只按 voiceId 与字数生成提示音
        return None

    def synthesize(self, voice_id: str, text: str, prompt_text: str, voices_dir: str) -> bytes:
        return _mock_wav(voice_id, text)

    def remove(self, voice_id: str, voices_dir: str) -> None:
        return None


class CosyVoice2Engine:
    name = "cosyvoice2"

    def __init__(self, model_dir: str, fp16: bool = False):
        self.lock = threading.Lock()
        self.model = None
        self._load_wav = None
        self.sample_rate = 24000
        self.detail = ""
        self._ready = False
        if not os.path.isdir(model_dir):
            self.detail = (
                "模型目录不存在：" + model_dir +
                "。请按 CosyVoice 官方说明下载 CosyVoice2-0.5B，或调整 --model-dir"
            )
            return
        try:
            from cosyvoice.cli.cosyvoice import CosyVoice2  # type: ignore
            from cosyvoice.utils.file_utils import load_wav  # type: ignore
        except Exception as e:  # ImportError 或它内部依赖缺失
            self.detail = (
                "没有找到 CosyVoice2 环境（" + type(e).__name__ + "：" + str(e) +
                "）。请先按 tools/voice/README.md 装好 CosyVoice，或先用 --engine mock 验证链路"
            )
            return
        try:
            self.model = CosyVoice2(model_dir, load_jit=False, load_trt=False, fp16=bool(fp16))
            self._load_wav = load_wav
            self.sample_rate = int(getattr(self.model, "sample_rate", 24000) or 24000)
            self._ready = True
            self.detail = "CosyVoice2 零样本：登记只保存参考录音与示范稿，合成时现场推理"
        except Exception as e:
            self.detail = "加载 CosyVoice2 失败：" + (str(e) or type(e).__name__)

    def status(self) -> tuple[bool, str]:
        return self._ready, self.detail

    def _require(self) -> None:
        if not self._ready or self.model is None:
            raise VoiceError("声音服务还没准备好：" + (self.detail or "未知原因"), 503)

    def enroll(self, voice_id: str, raw_path: str, mime: str, text: str, voices_dir: str) -> None:
        self._require()
        wav_path = os.path.join(voices_dir, voice_id + ".wav")
        ffmpeg = shutil.which("ffmpeg")
        if ffmpeg:
            cmd = [
                ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                "-i", raw_path, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav_path,
            ]
            try:
                r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
            except Exception as e:
                raise VoiceError("转换参考录音失败：" + (str(e) or type(e).__name__), 500)
            if r.returncode != 0 or not os.path.isfile(wav_path) or os.path.getsize(wav_path) < 256:
                err = (r.stderr or b"").decode("utf-8", "replace").strip().splitlines()
                tail = err[-1] if err else ("ffmpeg 退出码 " + str(r.returncode))
                raise VoiceError("这段录音转不成 wav：" + tail[:160], 400)
            return
        # 没有 ffmpeg：只有本身就是 wav 的录音能收（load_wav 会重采样到 16k）
        if _is_riff_wav(raw_path):
            shutil.copyfile(raw_path, wav_path)
            return
        raise VoiceError(
            "服务所在机器没有安装 ffmpeg，无法解码 " + (mime or "这种") +
            " 录音；请安装 ffmpeg，或在声音训练页改用「选音频文件」提交 wav",
            400,
        )

    def synthesize(self, voice_id: str, text: str, prompt_text: str, voices_dir: str) -> bytes:
        self._require()
        wav_path = os.path.join(voices_dir, voice_id + ".wav")
        if not os.path.isfile(wav_path):
            raise VoiceError("这个声音缺少参考录音文件，请在声音训练页重新登记", 409)
        try:
            import torch  # type: ignore
            import torchaudio  # type: ignore
        except Exception as e:
            raise VoiceError("服务缺少 torch / torchaudio：" + (str(e) or type(e).__name__), 503)
        try:
            prompt_wav = self._load_wav(wav_path, 16000)
        except Exception as e:
            raise VoiceError("读取参考录音失败：" + (str(e) or type(e).__name__), 500)
        fd, tmp_path = tempfile.mkstemp(prefix="nd_tts_", suffix=".wav", dir=voices_dir)
        os.close(fd)
        try:
            with self.lock:
                chunks = list(self.model.inference_zero_shot(text, prompt_text, prompt_wav, stream=False))
            if not chunks:
                raise VoiceError("模型没有输出任何音频", 500)
            speech = torch.cat([c["tts_speech"] for c in chunks], dim=1)
            torchaudio.save(tmp_path, speech, self.sample_rate)
            with open(tmp_path, "rb") as f:
                data = f.read()
            if len(data) < 64:
                raise VoiceError("模型输出的音频是空的", 500)
            return data
        except VoiceError:
            raise
        except Exception as e:
            raise VoiceError("合成失败：" + (str(e) or type(e).__name__), 500)
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    def remove(self, voice_id: str, voices_dir: str) -> None:
        try:
            os.unlink(os.path.join(voices_dir, voice_id + ".wav"))
        except OSError:
            pass


# --------------------------------------------------------------------------- #
#  存储
# --------------------------------------------------------------------------- #

def _meta_path(voices_dir: str, voice_id: str) -> str:
    return os.path.join(voices_dir, voice_id + ".json")


def _load_meta(voices_dir: str, voice_id: str) -> dict | None:
    if not ID_RE.match(voice_id or ""):
        return None
    try:
        with open(_meta_path(voices_dir, voice_id), "r", encoding="utf-8") as f:
            m = json.load(f)
        if not isinstance(m, dict) or m.get("id") != voice_id:
            return None
        return m
    except (OSError, ValueError):
        return None


def _write_meta(voices_dir: str, meta: dict) -> None:
    path = _meta_path(voices_dir, meta["id"])
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def _list_voices(voices_dir: str) -> list[dict]:
    out: list[dict] = []
    try:
        names = sorted(os.listdir(voices_dir))
    except OSError:
        return out
    for name in names:
        if not name.endswith(".json"):
            continue
        meta = _load_meta(voices_dir, name[:-5])
        if meta:
            out.append({"id": meta["id"], "name": meta.get("name", ""), "createdAt": meta.get("createdAt", "")})
    return out


# --------------------------------------------------------------------------- #
#  HTTP
# --------------------------------------------------------------------------- #

class VoiceHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, handler, *, engine, voices_dir: str, token: str, quiet: bool = False):
        super().__init__(addr, handler)
        self.engine = engine
        self.voices_dir = voices_dir
        self.token = token or ""
        self.quiet = quiet


class VoiceHandler(BaseHTTPRequestHandler):
    server_version = "NurtureVoice/1.0"
    protocol_version = "HTTP/1.1"

    # ---- 基础输出 -------------------------------------------------------- #

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003
        if getattr(self.server, "quiet", False):
            return
        sys.stderr.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Max-Age", "600")

    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True

    def _fail(self, status: int, message: str) -> None:
        self._send(status, {"error": message})

    # ---- 公共校验 -------------------------------------------------------- #

    def _check_auth(self) -> bool:
        token = self.server.token
        if not token:
            return True
        got = self.headers.get("Authorization", "") or ""
        want = "Bearer " + token
        if hmac.compare_digest(got.encode("utf-8"), want.encode("utf-8")):
            return True
        self._fail(401, "访问令牌不对：请对照声音服务启动时打印的令牌，重新填到声音训练页")
        return False

    def _read_json(self) -> dict:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None or not str(raw_len).strip():
            raise VoiceError("请求没有带内容长度（Content-Length）")
        try:
            length = int(str(raw_len).strip())
        except ValueError:
            raise VoiceError("请求的 Content-Length 不合法")
        if length <= 0:
            raise VoiceError("请求内容为空")
        if length > MAX_BODY:
            self.close_connection = True
            raise VoiceError("请求太大了（超过 40 MB）", 413)
        body = self.rfile.read(length)
        if len(body) != length:
            raise VoiceError("请求内容没有传完，请检查网络后重试")
        try:
            data = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise VoiceError("请求内容不是合法的 JSON")
        if not isinstance(data, dict):
            raise VoiceError("请求内容必须是一个 JSON 对象")
        return data

    # ---- 路由 ------------------------------------------------------------ #

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/") or "/"
        try:
            if path == "/health":
                ok, detail = self.server.engine.status()
                self._send(200, {"ok": bool(ok), "engine": self.server.engine.name, "detail": detail})
                return
            if path == "/":
                self._send(200, {
                    "name": "nurture-voice-server",
                    "engine": self.server.engine.name,
                    "endpoints": ["GET /health", "GET /voices", "POST /voices", "POST /tts", "DELETE /voices/<id>"],
                })
                return
            if path == "/voices":
                if not self._check_auth():
                    return
                self._send(200, {"voices": _list_voices(self.server.voices_dir)})
                return
            self._fail(404, "没有这个接口：" + path)
        except Exception as e:  # 兜底：永远回 JSON，前端才能显示原因
            self._internal(e)

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/") or "/"
        try:
            if path == "/voices":
                if not self._check_auth():
                    return
                self._enroll()
                return
            if path == "/tts":
                if not self._check_auth():
                    return
                self._tts()
                return
            self._fail(404, "没有这个接口：" + path)
        except VoiceError as e:
            self._fail(e.status, e.message)
        except Exception as e:
            self._internal(e)

    def do_DELETE(self) -> None:  # noqa: N802
        path = urlparse(self.path).path.rstrip("/") or "/"
        try:
            if path.startswith("/voices/"):
                if not self._check_auth():
                    return
                voice_id = unquote(path[len("/voices/"):])
                if not ID_RE.match(voice_id):
                    raise VoiceError("声音编号不合法")
                meta = _load_meta(self.server.voices_dir, voice_id)
                if not meta:
                    raise VoiceError("要删除的声音不存在（可能已经移除过）", 404)
                self.server.engine.remove(voice_id, self.server.voices_dir)
                for p in (_meta_path(self.server.voices_dir, voice_id),):
                    try:
                        os.unlink(p)
                    except OSError:
                        pass
                self._send(200, {"ok": True, "id": voice_id})
                return
            self._fail(404, "没有这个接口：" + path)
        except VoiceError as e:
            self._fail(e.status, e.message)
        except Exception as e:
            self._internal(e)

    def _internal(self, e: Exception) -> None:
        traceback.print_exc()
        self._fail(500, "声音服务处理失败：" + (str(e) or type(e).__name__))

    # ---- 业务 ------------------------------------------------------------ #

    def _enroll(self) -> None:
        data = self._read_json()
        name_raw = data.get("name")
        name = re.sub(r"\s+", " ", str(name_raw)).strip() if isinstance(name_raw, str) else ""
        if len(name) > MAX_NAME_CHARS:
            raise VoiceError("声音名称太长了（最多 %d 个字）" % MAX_NAME_CHARS)
        if not name:
            name = "我的声音"
        text_raw = data.get("text")
        text = str(text_raw).strip() if isinstance(text_raw, str) else ""
        if not text:
            raise VoiceError("缺少示范稿文本（text）：服务需要知道录音里读的是什么")
        if len(text) > 500:
            raise VoiceError("示范稿文本太长了（最多 500 字）")
        mime = data.get("mime")
        mime = mime.strip() if isinstance(mime, str) else ""
        duration_ms = data.get("durationMs")
        duration_ms = int(duration_ms) if isinstance(duration_ms, (int, float)) and duration_ms > 0 else 0
        blob = _decode_audio(data)

        voices_dir = self.server.voices_dir
        if len(_list_voices(voices_dir)) >= MAX_VOICES:
            raise VoiceError("声音数量已经到上限（%d 个），请先在 App 里移除不用的声音" % MAX_VOICES, 409)

        ext = ".wav" if _is_riff_wav_bytes(blob) else ".bin"
        fd, raw_path = tempfile.mkstemp(prefix="nd_up_", suffix=ext, dir=voices_dir)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(blob)
            voice_id = ""
            for _ in range(8):
                cand = "v" + secrets.token_hex(5)
                if not os.path.exists(_meta_path(voices_dir, cand)) and not os.path.exists(
                    os.path.join(voices_dir, cand + ".wav")
                ):
                    voice_id = cand
                    break
            if not voice_id:
                raise VoiceError("生成声音编号失败，请重试", 500)
            self.server.engine.enroll(voice_id, raw_path, mime, text, voices_dir)
            meta = {
                "id": voice_id,
                "name": name,
                "text": text,
                "mime": mime or "application/octet-stream",
                "durationMs": duration_ms,
                "bytes": len(blob),
                "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
            }
            try:
                _write_meta(voices_dir, meta)
            except Exception:
                self.server.engine.remove(voice_id, voices_dir)
                raise
            self._send(200, {"id": voice_id, "name": name})
        finally:
            try:
                os.unlink(raw_path)
            except OSError:
                pass

    def _tts(self) -> None:
        data = self._read_json()
        voice_id_raw = data.get("voiceId")
        voice_id = voice_id_raw.strip() if isinstance(voice_id_raw, str) else ""
        if not voice_id or not ID_RE.match(voice_id):
            raise VoiceError("缺少合法的声音编号（voiceId）")
        meta = _load_meta(self.server.voices_dir, voice_id)
        if not meta:
            raise VoiceError("这个声音在服务上不存在（可能被移除了），请在声音训练页重新登记", 404)
        text_raw = data.get("text")
        text = str(text_raw).strip() if isinstance(text_raw, str) else ""
        if not text:
            raise VoiceError("要合成的文本是空的")
        if len(text) > MAX_TEXT_CHARS:
            raise VoiceError("这段文本太长了（最多 %d 字），App 会按段发送" % MAX_TEXT_CHARS)
        wav = self.server.engine.synthesize(voice_id, text, meta.get("text", ""), self.server.voices_dir)
        self._send(200, {
            "audioBase64": base64.b64encode(wav).decode("ascii"),
            "mime": "audio/wav",
            "durationMs": int(_wav_seconds(wav) * 1000),
        })


def _is_riff_wav_bytes(blob: bytes) -> bool:
    return len(blob) >= 12 and blob[:4] == b"RIFF" and blob[8:12] == b"WAVE"


# --------------------------------------------------------------------------- #
#  启动
# --------------------------------------------------------------------------- #

def _lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
        finally:
            s.close()
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    try:
        return socket.gethostbyname(socket.gethostname())
    except OSError:
        return "127.0.0.1"


def make_server(args, host: str | None = None, port: int | None = None, quiet: bool = False) -> VoiceHTTPServer:
    voices_dir = os.path.join(os.path.abspath(args.data_dir), "voices")
    os.makedirs(voices_dir, exist_ok=True)
    if args.engine == "cosyvoice2":
        engine = CosyVoice2Engine(args.model_dir, fp16=bool(args.fp16))
    else:
        engine = MockEngine()
    token = args.token
    if token is None:
        token = secrets.token_hex(4)
    return VoiceHTTPServer(
        (host if host is not None else args.host, port if port is not None else args.port),
        VoiceHandler,
        engine=engine,
        voices_dir=voices_dir,
        token=token,
        quiet=quiet,
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="故事朗读的声音克隆参考服务")
    ap.add_argument("--host", default="0.0.0.0", help="监听地址（默认 0.0.0.0，局域网里的手机才能连）")
    ap.add_argument("--port", type=int, default=8010, help="监听端口（默认 8010）")
    ap.add_argument("--engine", choices=["mock", "cosyvoice2"], default="mock", help="合成引擎（默认 mock）")
    ap.add_argument("--model-dir", default="pretrained_models/CosyVoice2-0.5B", help="CosyVoice2 模型目录")
    ap.add_argument("--fp16", action="store_true", help="CosyVoice2 用半精度（显存小的显卡）")
    ap.add_argument("--data-dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"),
                    help="声音数据目录（默认 tools/voice/data）")
    ap.add_argument("--token", default=None,
                    help="访问令牌；不传会自动生成随机令牌，传空字符串表示不校验（只建议在可信本机网络这样做）")
    args = ap.parse_args(argv)

    try:
        srv = make_server(args)
    except OSError as e:
        sys.stderr.write("启动失败：%s（端口被占用的话换一个 --port）\n" % e)
        return 1
    except Exception as e:
        sys.stderr.write("启动失败：%s\n" % e)
        return 1

    ok, detail = srv.engine.status()
    ip = _lan_ip()
    shown_host = "127.0.0.1" if args.host in ("0.0.0.0", "::") else args.host
    real_port = srv.server_address[1]
    print("故事朗读 · 声音克隆参考服务")
    print("  引擎：%s%s" % (srv.engine.name, "（%s）" % detail if detail else ""))
    print("  状态：%s" % ("就绪" if ok else "未就绪 —— 接口会返回 503 和原因，前端能看到"))
    print("  本机地址：http://%s:%d" % (shown_host, real_port))
    if args.host in ("0.0.0.0", "::"):
        print("  局域网地址：http://%s:%d  ← 手机 / 平板在声音训练页填这个" % (ip, real_port))
    print("  访问令牌：%s" % (srv.token if srv.token else "未设置（不校验，仅限可信局域网）"))
    print("  数据目录：%s" % os.path.join(os.path.abspath(args.data_dir), "voices"))
    print("  Ctrl+C 停止；按段合成，第一段会慢一些")
    sys.stdout.flush()
    if not srv.token:
        sys.stderr.write("注意：没有设置访问令牌，同一局域网内任何人都能调用这个服务。\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
