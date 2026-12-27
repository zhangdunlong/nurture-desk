# 故事朗读 · 声音克隆参考服务

App 的「我的 → 故事朗读 → 朗读声音 → 声音克隆」需要一个**你自己运行**的合成服务。
本目录给出一份只依赖 Python 标准库的参考实现 `voice_server.py`，实现前端用到的全部接口；
默认 `mock` 引擎可以先把「填地址 → 测连接 → 录示范稿 → 登记 → 切克隆 → 故事里播放」整条链路跑通，
再换成 `cosyvoice2` 引擎做真正的零样本声音克隆。

> 服务只该跑在你自己的电脑或家里的服务器上（默认监听 `0.0.0.0:8010`，局域网可连）。
> 不要把端口直接暴露到公网；需要外网访问时请套 HTTPS 反代，并设置令牌。
>
> 只想不联网地换个音色？App 里的「我的音色 · 本机转换」不需要本服务：它在手机上估一份音色画像
> （基频 / 共振峰 / 明亮度），Android 上把系统朗读导出的每段 WAV 用本机 DSP 改造后播放；
> 本目录的服务负责的是真正的零样本克隆（登记录音 → 按段合成），两者互相独立。

## 快速开始

```bash
# 1) 冒烟：mock 引擎（不需要任何模型/显卡）
python tools/voice/voice_server.py

# 2) 真正克隆：CosyVoice2（先按下一节装好环境与模型）
python tools/voice/voice_server.py --engine cosyvoice2 --model-dir pretrained_models/CosyVoice2-0.5B
```

启动后终端会打印：

```
故事朗读 · 声音克隆参考服务
  引擎：mock（模拟引擎：只用于核对协议与前端播放，不做真正的声音克隆）
  状态：就绪
  本机地址：http://127.0.0.1:8010
  局域网地址：http://192.168.x.x:8010  ← 手机 / 平板在声音训练页填这个
  访问令牌：a1b2c3d4
  数据目录：…/tools/voice/data/voices
```

把「局域网地址」和「访问令牌」填进 App 声音训练页的「连接声音服务」，点「测试连接并保存」。
不传 `--token` 时会**自动生成随机令牌**（打印在上面）；`--token ""` 表示关闭校验（仅建议可信本机网络）。

常用参数：

| 参数 | 默认 | 说明 |
|---|---|---|
| `--host` | `0.0.0.0` | 监听地址；只给本机用可设 `127.0.0.1` |
| `--port` | `8010` | 监听端口（HTTP 明文，端口别与别的服务冲突） |
| `--engine` | `mock` | `mock` 或 `cosyvoice2` |
| `--model-dir` | `pretrained_models/CosyVoice2-0.5B` | CosyVoice2 模型目录 |
| `--fp16` | 关 | CosyVoice2 半精度（显存小的显卡） |
| `--data-dir` | `tools/voice/data` | 声音数据目录（`voices/<id>.json` 与参考录音） |
| `--token` | 自动生成 | 访问令牌；传空字符串关闭校验 |

## 接口协议

所有接口返回 JSON；出错时返回 `{ "error": "中文原因" }`（前端会直接显示）。
除 `GET /health` 外都要求 `Authorization: Bearer <token>`。
跨域：所有响应带 `Access-Control-Allow-Origin: *`，并处理 `OPTIONS` 预检
（会带 `Content-Type: application/json` 与 `Authorization` 两个请求头）。
这是给原生壳/局域网用的，**不使用 Cookie**；因此 `*` 不会带来凭据泄露。

App 的「测试连接并保存」会先查 `GET /health` 看引擎是否就绪，再用 `GET /voices` 验证令牌（`/health` 本身不校验令牌）。

### `GET /voices` — 列出已登记的声音

需要令牌。200：`{ "voices": [ { "id": "...", "name": "...", "createdAt": "..." } ] }`。

### `GET /health` — 服务状态（无需令牌）

200：

```json
{ "ok": true, "engine": "cosyvoice2", "detail": "CosyVoice2 零样本：登记只保存参考录音与示范稿，合成时现场推理" }
```

引擎没准备好（缺模型、缺依赖、模型加载失败）时仍返回 200，但 `ok: false`，`detail` 说明原因；
此时 `/voices`、`/tts` 返回 `503` 与同样的原因。

### `POST /voices` — 登记声音

请求：

```json
{
  "name": "妈妈的声音",
  "text": "天上有颗小星星，它困了。……",
  "audioBase64": "<音频文件的 base64，不带 data: 前缀>",
  "mime": "audio/mp4",
  "durationMs": 16200
}
```

- `name`：显示用名称（≤ 40 字，空则用「我的声音」）。
- `text`：**录音里实际读的示范稿**（≤ 500 字）。前端固定提交声音训练页展示的那段示范稿。
- `audioBase64`：手机是 `audio/mp4`（AAC），桌面/浏览器是 `audio/webm;codecs=opus` 或 `audio/mp4`，也接受 wav。
  解码后 256 字节 ~ 30 MB；整个请求 JSON 上限 40 MB。
- `durationMs`：可选，仅记录。

成功 200：

```json
{ "id": "v3f9a1c2b7d", "name": "妈妈的声音" }
```

错误：400（参数/音频不合法）、401（令牌不对）、409（声音数到上限 50）、413（录音过大）、500/503。

说明：`cosyvoice2` 是零样本克隆，「登记」不会训练模型，只是把参考录音转成 16k 单声道 wav
存在 `data/voices/<id>.wav`，并把示范稿文本写进 `data/voices/<id>.json`；合成时现场读参考音频推理。
`mock` 引擎不保存录音。

### `POST /tts` — 合成一段话

请求：

```json
{ "voiceId": "v3f9a1c2b7d", "text": "月亮从云的后面慢慢出来，说：来，到我这儿来。" }
```

- `text`：单次 ≤ 600 字（App 每段故事 ≤ 60 字，按段发送，并会提前预取下一段）。

成功 200：

```json
{ "audioBase64": "<wav 的 base64>", "mime": "audio/wav", "durationMs": 3200 }
```

错误：400（文本为空/过长）、401、404（声音不存在，需重新登记）、500、503。

### `DELETE /voices/<voiceId>` — 移除声音

成功 200：`{ "ok": true, "id": "v3f9a1c2b7d" }`；不存在返回 404。App 里点「移除这个声音」时会调用它；
即使这一步失败（服务连不上），App 也会清掉本机设置、不再使用这个声音。

## 引擎

### `mock`（默认）

不依赖任何模型。登记只校验参数；合成时按 `voiceId` 与字数生成一段 16kHz 单声道 16bit 的提示音
（听起来是嘀嘀声，不是人声），返回合法 wav。用途：

- 验证前端到服务的连通、跨域、令牌、超时；
- 验证「登记 → 切换 → 故事逐段合成播放 → 预取下一段」整条链路；
- 自测协议（见下）。

### `cosyvoice2`

零样本声音克隆，基于 [CosyVoice](https://github.com/FunAudioLLM/CosyVoice) 的 `CosyVoice2`。
本仓库**不包含** CosyVoice 的代码与模型，需要按它的官方说明单独准备：

1. 按官方仓库 `CosyVoice` 安装依赖（Python 3.10、PyTorch、`torchaudio` 等），并下载
   `CosyVoice2-0.5B`（或其它 CosyVoice2 模型）到某个目录；
2. 确保 `python -c "from cosyvoice.cli.cosyvoice import CosyVoice2"` 能成功（与运行本服务的 Python 是同一个环境）；
3. 安装 `ffmpeg` 并加入 `PATH` —— 浏览器录的 webm、手机录的 m4a 都靠它转成 16k 单声道 wav。
   没有 ffmpeg 时只接受本身就是 wav 的录音（页面里「选音频文件」可以选 wav）；
4. 启动：`python tools/voice/voice_server.py --engine cosyvoice2 --model-dir <模型目录> [--fp16]`。

行为：`enroll` 用 ffmpeg 转码参考录音；`synthesize` 调 `inference_zero_shot(text, prompt_text, prompt_wav, stream=False)`，
把分片拼接后经 `torchaudio` 写成临时 wav 再读成 bytes 返回，临时文件随即删除。推理有全局锁，并发请求会排队
（App 正常只有一台设备逐段请求）。

显存不足时加 `--fp16`；模型加载失败不会让服务崩溃，`/health` 会带着原因返回 `ok: false`，App 的「测试连接」会显示它。

## 自测

```bash
python tools/voice/test_voice_server.py
```

8 条用例覆盖：`/health` 公开可达、业务接口强制令牌、`OPTIONS` 预检、登记→合成（校验 RIFF/WAVE 头与采样参数）→列表→删除→重复删除 404、
名称默认值与参数校验、路径穿越与非法 `voiceId`、坏 JSON 与未知路径、`cosyvoice2` 缺模型时的降级行为。
只依赖标准库，mock 引擎，毫秒级跑完。

## 安全与隐私口径

- 录音是生物特征：只应存在你自己控制的机器上。服务把参考录音放在 `--data-dir` 下的 `voices/`，请勿提交进版本库。
- 前端不会把录音、声线画像、声音编号、令牌同步到家庭账号；只有点「开始录音登记」并成功后，录音才发到本页填的服务地址。
- 令牌只存本机 `localStorage`，只放在 `Authorization` 头里，不拼进 URL；服务端用常量时间比较。
- 服务端不记录请求正文；日志只有 `[时间] "方法 路径 HTTP/1.1" 状态 字节数`。
- 不要把本服务直接暴露到公网：它没有限流，也没有 TLS。要在外面听，请放在你已有的 HTTPS 反代后面，并把地址改成 `https://...`。

## 已知限制

- **网页版 + HTTPS 站点**：站点 CSP 为 `connect-src 'self' https:`，浏览器会拦下对 `http://` 局域网服务的请求。
  安卓 App（从 APK 加载）与桌面端不受这条响应头约束；网页版请给服务套 HTTPS，或直接用 App。
- CosyVoice2 第一段合成有首包延迟（尤其是首次推理加载）；App 每段 ≤ 60 字、播放当前段时预取下一段来掩盖等待。
- 声音克隆仅用于自家人的故事朗读，请勿用于冒充他人或对外发布。
