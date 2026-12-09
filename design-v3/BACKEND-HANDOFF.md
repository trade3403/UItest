# GlobalChat · 后端对接手册

先从 [76 个页面的路由与接口对照](BACKEND-PAGE-MAP.md) 找到要对接的页面，再用本手册确认配置、调用方式和验证步骤。

## 1. 启动对接分支

```bash
git clone --branch integration/globalchat-backend-ready https://github.com/trade3403/UItest.git
cd UItest
npm --prefix original/apps/globalchat_uniapp ci
bash design-v3/prepare.sh
VITE_GLOBALCHAT_API_ORIGIN=https://YOUR-TEST-HOST npm --prefix design-v3/.app run dev:h5
```

将示例域名换成团队提供的 **HTTPS 测试服务根地址**，例如 `https://api-test.example.com`。不要带 `/api/v1`、查询参数或片段。没有配置时，客户端运行在演示模式。H5 由测试服务允许开发页面 Origin 的跨域请求，跨域策略应覆盖实际用到的方法和 `Authorization`、`Content-Type`。使用两套隔离的测试账号，凭据和令牌不进 Git、日志或公共构建。

开发服务器启动后，可打开 `/#/pages/account-access?screen=3` 登录，或用 [逐页路由表](BACKEND-PAGE-MAP.md) 直达其他界面。环境变量变化后重启 Vite，重新构建才会写入产物。

## 2. 源码位置

- [工程准备脚本](prepare.sh) 复制原 uni-app 到 `design-v3/.app`，再应用设计覆盖和各批组件变更。
- [新版页面源码](pages/) 覆盖登录、消息首页和单聊；其余页面以 [原 Vue 文件](../original/apps/globalchat_uniapp/src/pages/) 为基线，具体覆盖通过准备脚本和 [覆盖脚本](scripts/) 应用。
- [请求封装 social-client.ts](../original/apps/globalchat_uniapp/src/services/social-client.ts) 管理 API Origin、会话和请求。修改 API 调用要改受 Git 跟踪的源码。重新执行准备脚本会覆盖 `.app/src` 中直接修改的文件。
- [现有 Rust 接口参考](https://github.com/trade3403/UItest/blob/integration/wechat-uniapp-api-handoff-20261128/wechat-reference/BACKEND_API_HANDOFF.md) 给出服务端现状、参数、响应及尚缺能力。接口可能已变更，联调时以团队部署的测试版本为准。

## 3. 已接入的请求

表中路径以 `/api/v1` 为前缀。注册、登录以外的已登录请求由客户端统一加 `Authorization: Bearer <access_token>`。普通请求使用 JSON，附件上传沿用客户端原始文件上传约定。

| 分组 | 入口 | 方法、路径与主要参数 |
| --- | --- | --- |
| A | 注册、登录、退出 | `POST /register`、`POST /login` 传 `username, password`；`POST /logout` 注销会话 |
| F | 好友与申请 | `GET /friends`、`GET /friend-requests`；`POST /friend-requests` 传 `recipient_id, message`；`POST /friend-requests/{id}/response` 传 `decision` |
| C | 会话与私聊 | `GET /conversations?limit=100`、`GET /conversations/{username}/messages?limit=100`；`POST /messages` 传 `recipient_id, client_msg_id, body`，可带 `attachment_id` |
| M | 图片、语音和文件 | `POST /attachments?kind={kind}` 传文件数据；消息或朋友圈引用返回的附件 ID；`GET /attachments/{id}` 下载 |
| G | 群聊列表、创建、成员、消息 | `GET /groups`、`POST /groups` 传 `name`；`GET /groups/{id}/members`；`GET /groups/{id}/messages?limit=100`；`POST /groups/{id}/messages` 传 `client_msg_id, body`，可带 `attachment_id` |
| G | 入群、邀请与审核 | `GET/POST /group-join-requests`，提交时传 `group_id`；`POST /group-join-requests/{id}/response`；`POST /groups/{id}/invitations` 传 `username`；`GET /group-invitations`、`POST /group-invitations/{id}/response` |
| T | 朋友圈 | `GET/POST /moments`，发布传 `body, image_ids`；`POST /moments/{id}/like` 传 `liked`；`POST /moments/{id}/comments` 传 `body`；`DELETE /moments/{id}` |
| P | 我的资料与头像 | `GET/POST /profile/me`，修改传昵称、签名、地区和头像相关字段；头像走 M，精确字段见 `saveMyProfile` |
| V | 一对一音视频 | `POST/GET /calls`、`GET /calls/{id}`、`POST /calls/{id}/actions`、`GET/POST /calls/{id}/signals`；信令与媒体处理沿用 `call-live` 及现有通话模块 |

`username` 使用真实账号 ID，群、附件、申请和来电使用后端实际资源 ID。重试发送消息时应保留同一个 `client_msg_id`。只有后端确认成功后才显示处理成功，401 检查会话，403 检查权限，409 核对是否重复或状态已变化。

## 4. 双账号联调顺序

1. **账号**：用 A、B 两个独立浏览器会话注册并登录，检查失败提示和退出登录。
2. **好友与私聊**：A 按准确账号 ID 向 B 发申请，B 同意后双方看到好友，再往返发送消息。刷新会话，确认能读取历史。
3. **群聊与媒体**：创建群、发送或审核邀请、查看群成员，往返发送群消息；用授权与未授权账号分别验证附件访问。
4. **个人资料与朋友圈**：修改昵称或头像后重新读取，验证发布、点赞、评论和删除相关的服务端结果。
5. **语音与视频**：用两个可访问 HTTPS 测试站点的设备分别验证呼出、来电、接听、拒绝、挂断及取消。观察媒体授权拒绝、网络中断和摄像头关闭状态。通话记录和状态演示页不能代替这一步。

短信验证码、找回密码、多人通话、黑名单、转发、真实设备管理、部分偏好和反馈仍以逐页表中的演示范围为准。项目已通过类型检查、H5 编译及 76 个演示路由的打开检查。真实后端联调需要实际测试服务和账号。
