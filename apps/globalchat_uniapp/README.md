# GlobalChat uni-app

GlobalChat uni-app 提供聊天首页、模拟会话、账号入口等 73 个页面状态。搜索、置顶筛选和偏好切换可直接操作。

## 云端 H5 预览

[打开 GlobalChat](https://globalchat-h5-preview.trade3403.chatgpt.site)。这是私有预览。如提示登录，请使用有访问权限的 ChatGPT 账号。

| 页面 | 预览入口 |
| --- | --- |
| 账号密码登录 | [打开页面](https://globalchat-h5-preview.trade3403.chatgpt.site/#/pages/account-access?screen=3) |
| 短信验证码登录 | [打开页面](https://globalchat-h5-preview.trade3403.chatgpt.site/#/pages/account-access?screen=4) |
| 注册账号 | [打开页面](https://globalchat-h5-preview.trade3403.chatgpt.site/#/pages/account-access?screen=5) |

上述旧版 H5 云端预览仍为演示版本，并未同步部署本开发分支；本分支的账号密码注册/登录已接入 Rust 测试 API（需显式配置安全 HTTPS 网关），短信验证码和找回密码仍未接入。

## 本地运行

```sh
cd apps/globalchat_uniapp
npm ci
npm run typecheck
npm run build:h5
npm run dev:h5
```

本地 H5 联调请直接请求线上 API（服务端已开 CORS）：

```sh
VITE_GLOBALCHAT_API_ORIGIN=https://g.aikissgo.com npm run dev:h5
```

测试账号：`demoa` / `demob`，密码均为 `Demo1234`（已互为好友）。完整接口见 [`docs/api-v1.md`](../../docs/api-v1.md)。

可选：开发服务器也可把 `/api` 代理到线上；改打本机 Rust 时：

```sh
GLOBALCHAT_API_PROXY_TARGET=http://127.0.0.1:8788 npm run dev:h5
```

也可以将 `dist/build/h5` 作为静态站点运行。当前构建使用哈希路由。受限网络沙箱可以用 `CI=1 npm run build:h5` 跳过 uni-app 的编译器更新探测。

`npm run build:app` 生成 App 资源，输出在 `dist/build/app`，可通过 HBuilderX 导入运行。Android/iOS 的安装包、系统状态栏和手势安全区需在相应设备上验证。

点右上角加号即可切换主题和语言。偏好保存在本机。底部导航可进入通讯录、发现、通话和个人资料页面。

[设计源文件](../../design/uniapp-chat-home/README.md) · [构建与视觉验收记录](../../design/uniapp-chat-home/validation/README.md)


## 第一阶段：73 页产品真实社交功能（开发分支）

本开发分支仍使用原始 73 页面状态与原来的导航和视觉资源，不替换为独立 mockup。
当且仅当设置 `VITE_GLOBALCHAT_API_ORIGIN` 且成功登录后，下列页面会读取 Rust 账号测试 API 的真实数据：

- 原登录/注册页：`/pages/account-access?screen=3` / `screen=5`（账号 ID 为小写字母、数字、下划线 3-32 位；密码至少 6 位）。
- 通讯录 `/pages/chat-contacts`：查看真实好友、申请、接受与拒绝；名片可发起音视频。
- 群组 `/pages/chat-groups`：创建群聊、查看成员、按 32 位群 ID 申请入群、群主审核、群邀请与接受。
- 单聊/群聊 `/pages/chat-single`：真实消息发送与最近 100 条历史记录。聊天首页显示服务端会话和群组。
- **1 对 1 语音/视频**：`/pages/call-live`，信令走 `/api/v1/calls`，媒体用浏览器 WebRTC；登录后会轮询来电并弹窗。
- 登录 token 会写入本机 Storage，刷新后可恢复会话；密码不会落盘。

默认**不配置 Rust API 网关**，原 UI 预览依旧可访问，但发送真实好友申请、创建群聊、登录 Rust 账号等功能不会假报成功。短信验证码仍未接入。

当前已部署的 H5 联调地址：https://g.aikissgo.com （需两个账号分别登录后互拨；建议分房间或戴耳机，并允许麦克风权限）。

### 配置受控的 HTTPS 测试网关

```sh
cd apps/globalchat_uniapp
VITE_GLOBALCHAT_API_ORIGIN=https://your-reviewed-test-gateway.example \
  CI=1 npm run build:h5
```

只能使用经过审查的独立 HTTPS 测试网关。现有 Rust 实验服务仅允许监听本机 loopback，**不能直接通过公网访问，也不得把它无认证地暴露到网络**。配置反向代理、TLS、适当的 CORS 和安全措施之后，才可以进行跨设备实际联调。旧版 `c.aikissgo.com` Matrix/Tuwunel 接口不是本 Rust 账号 API，不得直接作为上述变量使用。

### 真实服务端联调测试

该分支整合了 `globalchat-rust-server-test/` 作为独立测试服务，不属于仓库顶层 Cargo workspace。运行：

```sh
cargo test --manifest-path globalchat-rust-server-test/Cargo.toml
python3 globalchat-rust-server-test/scripts/social_phase1_test.py
cd apps/globalchat_uniapp && npm ci && npm run typecheck && CI=1 npm run build:h5
```

三账号脚本创建临时 Alice、Bob、Carol 账号与 SQLite 数据库，验证好友审批和拒绝、申请幂等、入群权限、非群成员消息隔离、入群前消息不可见，以及持久化数据。专用 CI：`.github/workflows/social-phase1.yml`。

**状态说明：** 代码完成并不等于 CI 已通过或公网已部署。以 GitHub Actions 运行结果和后续真实 HTTPS/Android 联调为准。
