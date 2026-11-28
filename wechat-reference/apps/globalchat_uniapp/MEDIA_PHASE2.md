# GlobalChat 73 页 · 第二阶段图片、语音、文件收发

开发分支：`feat/globalchat-73-media-phase2-20261124`，基于第一阶段 `feat/globalchat-73-social-phase1-20261124`，保留原有 73 页状态和视觉。

## 已实现代码

- 图片：原聊天页“附件 → 相册 / 拍照”调用真实文件选择，读取二进制，上传至 Rust，发送附件 ID。列表中带鉴权读取缩略图，点击可查看原图。
- 语音：H5 使用真实浏览器 MediaRecorder 麦克风授权；App 使用 uni.getRecorderManager。点击麦克风开始，点击录音按钮发送，也可取消。消息收发后从 Rust 读取，并用音频播放器播放。
- 文件：原附件面板“文件”选择文件并发送，点击历史文件下载；H5 使用浏览器下载，App 尝试存储到本地文件系统再打开。原生文件选择 API 的可用性受 App 运行时版本影响，需真机验证。
- 所有附件上传都采用原生二进制 HTTP Body，而不是 `uni.uploadFile` 的 multipart 格式；Rust API 有独立 Bearer 权限校验，最多 5 MiB。
- 图片、语音与文件在服务端消息中引用 `attachment_id`，SQLite 保存内容与元数据；没有登录或未配置 HTTPS 测试服务端时不会假报发送成功。
- 附件上传成功但消息发送不确定时，客户端提供“重试发送”并使用相同的 `client_msg_id`。
- 会话加载最多 100 条历史，自动预加载最近 12 张图片，其他附件按点击加载；离开页面释放 H5 临时 Blob URL。

## 真实自动化验证（每次 push）

`.github/workflows/media-phase2.yml` 会执行：

1. Rust unit tests 和第一阶段三账号好友/入群回归测试。
2. `globalchat-rust-server-test/scripts/media_phase2_test.py` 真实 HTTP 上传图片、语音、文件，检查 A/B/C 账号单聊和群聊的授权下载、入群前附件隔离，以及 SQLite 二进制内容。
3. H5 `npm ci`、`npm run typecheck`、`CI=1 npm run build:h5`。
4. 使用 Playwright Chromium 对 73 页实际构建进行浏览器录屏。
5. 再构建配置本地 HTTPS 测试网关的 H5；`scripts/run-media-browser-e2e.py` 启动隔离的 Rust/SQLite 和临时自签名 TLS 反代，`scripts/record-media-e2e.mjs` 通过真实 UI 登录 Alice/Bob、选图、录音、传文件、群聊发图和下载，执行后保存 WebM 视频。
6. 无论浏览器测试成功还是失败，`actions/upload-artifact@v4` 都会尝试上传 `test-results/recordings/`，包含 `globalchat-media-alice.webm`、`globalchat-media-bob.webm`、截图、日志和 JSON。

**重要边界：** 录屏使用真实 Chromium 和 Rust 服务端，但测试麦克风输入是 Chromium 合成音源（无需硬件），并非 Android 真机或真实公网 HTTPS 网关。App 端选择文档/麦克风权限、系统文件预览以及 Android MP4 录屏仍需相应设备验收。不要把 H5 录屏当成 Android 真机验证。

## 运行

```bash
python3 globalchat-rust-server-test/scripts/media_phase2_test.py
cd apps/globalchat_uniapp
npm ci
npm run typecheck
CI=1 npm run build:h5
# Playwright 与 Chromium 安装后：
node scripts/record-h5-smoke.mjs
CI=1 VITE_GLOBALCHAT_API_ORIGIN=https://127.0.0.1:41927 npm run build:h5
python3 scripts/run-media-browser-e2e.py
```

不可把 `https://c.aikissgo.com` 的 Matrix/Tuwunel 服务当成 Rust 附件网关；这个分支尚未部署公网 Rust 网关。并且不保存 Bearer token 到本机持久化存储。
