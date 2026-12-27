#!/usr/bin/env python3
"""voice_server.py 的协议自测（只用标准库，mock 引擎）。

跑法：
    python tools/voice/test_voice_server.py
"""
import base64
import http.client
import io
import json
import os
import sys
import tempfile
import threading
import types
import unittest
import wave

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import voice_server as vs  # noqa: E402


def fake_audio(seconds=0.6, rate=16000):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x01\x00" * int(rate * seconds))
    return buf.getvalue()


class VoiceServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        args = types.SimpleNamespace(
            host="127.0.0.1", port=0, engine="mock",
            model_dir=os.path.join(cls.tmp.name, "no-model"),
            fp16=False, data_dir=cls.tmp.name, token="tok-test",
        )
        cls.srv = vs.make_server(args, host="127.0.0.1", port=0, quiet=True)
        cls.port = cls.srv.server_address[1]
        cls.thread = threading.Thread(target=cls.srv.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.tmp.cleanup()

    # ---- helpers -------------------------------------------------------- #

    def req(self, method, path, body=None, token="tok-test", raw_body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        payload = None
        if raw_body is not None:
            payload = raw_body
            headers["Content-Type"] = "application/json"
        elif body is not None:
            payload = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        conn.request(method, path, body=payload, headers=headers)
        res = conn.getresponse()
        data = res.read()
        hdrs = dict(res.getheaders())
        conn.close()
        parsed = None
        if data:
            try:
                parsed = json.loads(data.decode("utf-8"))
            except ValueError:
                parsed = None
        return res.status, hdrs, parsed

    def enroll(self, token="tok-test", **over):
        body = {
            "name": "测试声音",
            "text": "天上有颗小星星。",
            "audioBase64": base64.b64encode(fake_audio()).decode("ascii"),
            "mime": "audio/wav",
            "durationMs": 600,
        }
        body.update(over)
        return self.req("POST", "/voices", body, token=token)

    # ---- tests ---------------------------------------------------------- #

    def test_health_is_public_and_reports_engine(self):
        status, hdrs, data = self.req("GET", "/health", token=None)
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertEqual(data["engine"], "mock")
        self.assertTrue(data["detail"])
        self.assertEqual(hdrs.get("Access-Control-Allow-Origin"), "*")

    def test_auth_required_on_business_endpoints(self):
        status, _, data = self.req("POST", "/voices", token=None)
        self.assertEqual(status, 401)
        self.assertIn("令牌", data["error"])
        status, _, _ = self.enroll(token="wrong")
        self.assertEqual(status, 401)
        status, _, _ = self.req("POST", "/tts", {"voiceId": "v1", "text": "你好"}, token=None)
        self.assertEqual(status, 401)
        status, _, _ = self.req("DELETE", "/voices/v1", token=None)
        self.assertEqual(status, 401)
        status, _, _ = self.req("GET", "/voices", token=None)
        self.assertEqual(status, 401)
        status, _, _ = self.req("GET", "/voices", token="wrong")
        self.assertEqual(status, 401)

    def test_options_preflight(self):
        status, hdrs, _ = self.req("OPTIONS", "/tts", token=None)
        self.assertEqual(status, 204)
        self.assertEqual(hdrs.get("Access-Control-Allow-Origin"), "*")
        self.assertIn("Authorization", hdrs.get("Access-Control-Allow-Headers", ""))
        self.assertIn("DELETE", hdrs.get("Access-Control-Allow-Methods", ""))

    def test_enroll_tts_delete_roundtrip(self):
        status, _, data = self.enroll()
        self.assertEqual(status, 200, data)
        vid = data["id"]
        self.assertTrue(vs.ID_RE.match(vid))
        self.assertEqual(data["name"], "测试声音")

        status, _, tts = self.req("POST", "/tts", {"voiceId": vid, "text": "宝宝，晚安。"})
        self.assertEqual(status, 200, tts)
        self.assertEqual(tts["mime"], "audio/wav")
        wav = base64.b64decode(tts["audioBase64"])
        self.assertEqual(wav[:4], b"RIFF")
        self.assertEqual(wav[8:12], b"WAVE")
        with wave.open(io.BytesIO(wav), "rb") as w:
            self.assertEqual(w.getnchannels(), 1)
            self.assertEqual(w.getsampwidth(), 2)
            self.assertEqual(w.getframerate(), 16000)
            self.assertGreater(w.getnframes(), 8000)
        self.assertGreater(tts["durationMs"], 300)

        status, _, listing = self.req("GET", "/voices")
        self.assertEqual(status, 200)
        self.assertIn(vid, [v["id"] for v in listing["voices"]])

        status, _, gone = self.req("DELETE", "/voices/" + vid)
        self.assertEqual(status, 200)
        self.assertTrue(gone["ok"])
        status, _, again = self.req("DELETE", "/voices/" + vid)
        self.assertEqual(status, 404)
        self.assertIn("不存在", again["error"])
        status, _, tts2 = self.req("POST", "/tts", {"voiceId": vid, "text": "你好"})
        self.assertEqual(status, 404)
        self.assertIn("不存在", tts2["error"])

    def test_enroll_defaults_and_validation(self):
        status, _, data = self.enroll(name="   ")
        self.assertEqual(status, 200)
        self.assertEqual(data["name"], "我的声音")

        status, _, data = self.enroll(audioBase64="")
        self.assertEqual(status, 400)
        self.assertIn("录音", data["error"])

        status, _, data = self.enroll(audioBase64="!!!not-base64!!!")
        self.assertEqual(status, 400)

        tiny = base64.b64encode(b"abc").decode("ascii")
        status, _, data = self.enroll(audioBase64=tiny)
        self.assertEqual(status, 400)
        self.assertIn("太短", data["error"])

        status, _, data = self.enroll(text="")
        self.assertEqual(status, 400)
        self.assertIn("示范稿", data["error"])

    def test_tts_validation_and_traversal(self):
        status, _, data = self.req("POST", "/tts", {"voiceId": "../../etc/passwd", "text": "你好"})
        self.assertEqual(status, 400)
        status, _, data = self.req("POST", "/tts", {"voiceId": "v-nope", "text": "你好"})
        self.assertEqual(status, 404)
        status, _, data = self.req("DELETE", "/voices/..%2F..%2Fetc")
        self.assertEqual(status, 400)

        status, _, data = self.enroll()
        vid = data["id"]
        status, _, data = self.req("POST", "/tts", {"voiceId": vid, "text": ""})
        self.assertEqual(status, 400)
        status, _, data = self.req("POST", "/tts", {"voiceId": vid, "text": "啊" * 601})
        self.assertEqual(status, 400)
        self.req("DELETE", "/voices/" + vid)

    def test_bad_json_and_unknown_paths(self):
        status, _, data = self.req("POST", "/voices", raw_body=b"{not json")
        self.assertEqual(status, 400)
        self.assertIn("JSON", data["error"])
        status, _, data = self.req("POST", "/nope", {})
        self.assertEqual(status, 404)
        status, _, data = self.req("GET", "/nope")
        self.assertEqual(status, 404)

    def test_cosyvoice_engine_degrades_cleanly(self):
        eng = vs.CosyVoice2Engine(os.path.join(self.tmp.name, "missing-model"))
        ok, detail = eng.status()
        self.assertFalse(ok)
        self.assertIn("模型目录不存在", detail)
        with self.assertRaises(vs.VoiceError) as ctx:
            eng.enroll("v1", __file__, "audio/wav", "示范稿", self.tmp.name)
        self.assertEqual(ctx.exception.status, 503)
        self.assertIn("没准备好", ctx.exception.message)


if __name__ == "__main__":
    unittest.main(verbosity=2)
