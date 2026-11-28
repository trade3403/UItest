# 新 UI 开发者交接任务：好友 / 加群 / 群聊

**负责人：UItest 新版 UI 开发人员。** 交付目标是 UItest 正在设计的新版 GlobalChat 页面连接真实 Rust 账号 API，而不是重新画原版 73 屏，也不是复制演示截图冒充功能。

开始前阅读 [README](./README.md)、[后端 API 对接手册](./BACKEND_API_HANDOFF.md) 和 [旧版 API 封装](./apps/globalchat_uniapp/src/services/social-client.ts)。对接的源代码版本固定为 WeChat commit **9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e**。

## 推荐实现顺序

### P0 — 真实账号与会话

- 使用 registerAccount、loginAccount、logoutAccount、currentAccount；网络报错和 401 必须正确处理。
- 在新 UI 页面统一使用单个 API 适配层，优先迁移 social-client.ts 的已有请求/类型，勿在每个组件里手写 Authorization。
- **只接受后端实际返回的结果**，禁止 MockAdapter 与真实消息流混合。
- 由后端人员提供受控 HTTPS 测试地址；没有配置时展示“服务未配置”，不能“登录成功”。

### P1 — 加好友

- 新 UI “添加好友”输入准确 username；调用 POST /friend-requests。
- “新的朋友”显示 GET /friend-requests 的 incoming/outgoing；允许 accept/reject；显示 pending、accepted。
- “通讯录”来自 GET /friends；重新登录后仍显示真正已建立的好友关系。
- 验收：Alice 申请 Bob → Bob 审核通过 → Alice/Bob 两边好友列表一致；不认识的用户名返回 404；拒绝申请不应入好友表。
- **用户关键词搜索不存在**；不得展示伪造的“搜索成功”。此项需后端另行提供接口。

### P2 — 创建群 / 申请入群 / 邀请入群

- “创建群”调用 POST /groups，保存真实 group ID；“我的群”来自 GET /groups。
- “申请入群” POST /group-join-requests，群主查看 incoming 并 accept/reject；通过后刷新成员与群列表。
- “邀请好友” POST /groups/{id}/invitations，受邀人 GET /group-invitations 后 accept/**decline**；通过后变为群成员。
- 群详情与成员来自 GET /groups/{id}、/members；修改群名和公告使用 PATCH /groups/{id}；群主权限由后端决定。
- 验收：群主 Alice 建群 → Bob 申请 → Alice 同意 → Bob 真正出现在 /members；或 Alice 邀请 Bob → Bob 接受 → 入群。测试非群主修改资料返回 403、已入群重复申请 409、退群和踢人后的消息权限。
- **群名搜索、公开群发现目前不存在**；如新版 UI 要搜索，必须后端先补 API，当前只能通过准确 group_id。

### P3 — 真实群聊

- 群聊页 POST /groups/{id}/messages 发送文字，GET /groups/{id}/messages 分页拉历史。保持 client_msg_id 稳定，使网络失败重试幂等。
- 收到群消息与手动阅读分开处理：GET /groups/{id}/sync、POST /acks、POST /read。消息上传必须服务器确认后显示 accepted，失败有重试入口。
- 验收：Alice/Bob 双账号互发消息、离线后恢复、分页、重复发送不新增重复消息；未入群的 Mallory 不能查看该群消息。
- 需要语音、图片则先调用原始二进制 POST /attachments，得到附件 id 后再引用 POST /groups/{id}/messages；Bob 以自己的登录会话下载并查看/播放。

### P4 — 完整产品打磨（完成 P1–P3 后）

- 微信风格的消息时间、好友申请状态、未读数、群成员权限、图片预览、语音播放、空状态与错误重试。
- 登录状态/账号资料/设备管理可继续复用 social-client.ts 中 profile、preferences、favorites、devices、password 等现成 API。
- iOS/Android 的麦克风、相册和弱网恢复做真机验收，浏览器 H5 测试不能代替。

## 交付验收格式

每个 PR 至少包含：

1. 本次新 UI 改动文件清单及对应的 API（方法、路径、JSON）。
2. 后端与前端代码版本/运行方式（标明测试环境，不可声称上线）。
3. **真实双账号** UI 截图、必要的操作录像与测试日志；证明真实网络 API 及数据库结果，不能只有截图。
4. 至少覆盖 400、401、403、404、409 和网络断开场景；token 不能出现在日志和录像里。
5. 明确未完成项及需要后端人员添加的新接口，避免把未接通页面标为“完成”。
6. 保留 UItest 的 design-v3 视觉体系，不直接覆盖已完成的设计；参考目录只读。

## 可以直接交给 Codex / UI 开发人员的工作指令

> 请从 UItest 分支 integration/wechat-uniapp-api-handoff-20261128 开始阅读 wechat-reference/README.md 与 BACKEND_API_HANDOFF.md，以及 wechat-reference/apps/globalchat_uniapp/src/services/social-client.ts。只在 UItest 新 UI 的实际工程文件中实现好友申请、审核、群创建、入群审批、群邀请、群成员、真实群聊发送与历史，不修改 wechat-reference 的快照。所有成功状态必须来自真实 Rust API 响应；禁止 MockAdapter 假成功。当前用户搜索和公开群搜索 API 不存在，请列为后端待开发。请按 P1、P2、P3 顺序提交分支和 PR，每项提供双账号实测截图/日志及 401/403/409 失败用例。不要修改 trade3403/wechat、部署公网服务、更新持久化配置或提交任何令牌。
