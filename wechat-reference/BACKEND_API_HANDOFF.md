# GlobalChat · 后端接口对接手册（给 UItest 新版 UI 开发者）

> **状态：接口源码已存在于 WeChat 的 Rust 实验性账号服务，非生产稳定 API。** 本文件以 2026-11-24 GlobalChat Phase 5 的源码快照为准，不是接口设计设想。2026-11-28 复制到 UItest；后续如 Rust 改动，以实际服务端行为为准。未在此分支启动公网 API，不能直接填写假域名做“真实对接”。

## 0. 代码和版本定位

- **新 UI 工作仓库**：https://github.com/trade3403/UItest
- **本次独立分支**：integration/wechat-uniapp-api-handoff-20261128
- **旧版 uni-app 完整参考**：wechat-reference/apps/globalchat_uniapp/
- **旧版已封装前端 API（必读）**：wechat-reference/apps/globalchat_uniapp/src/services/social-client.ts
- **完整页面参考**：wechat-reference/apps/globalchat_uniapp/src/pages/
- **后端原仓库**：https://github.com/trade3403/wechat/tree/feat/globalchat-73-account-phase5-20261124/globalchat-rust-server-test
- **精确源码提交**：9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e
- **Rust 路由实现**：globalchat-rust-server-test/src/{auth,social,groups,group_invites,group_admin,attachments,profile,moments,account_features,calls}.rs
- **参考测试**：globalchat-rust-server-test/scripts/social_phase1_test.py，以及 media_phase2_test.py、account smoke、phase5 对接测试。

**重要：UItest 仓库原有 original/、design-v3/ 和其他设计文件没有被覆盖**。复制目录是静态源码快照，不会自动改变 UItest 正在运行的页面。新 UI 应把自己设计的组件接到下面的 API，不必照抄旧版视觉样式。

## 1. 环境 / 安全 / 通用协议

- API 基础路径：HTTPS_ORIGIN/api/v1/。前端从环境变量 **VITE_GLOBALCHAT_API_ORIGIN** 读取 HTTPS_ORIGIN。social-client.ts 要求真实 HTTPS origin（无路径、无 query），缺省时不调用真实接口。
- 除 POST /api/v1/register、POST /api/v1/login 外，账号 API 均须携带 HTTP Header：Authorization: Bearer ACCESS_TOKEN；普通 JSON 请求还须 Content-Type: application/json。
- 注册用户名：3–32 位，小写字母、数字、下划线；密码长度 12–256 字节；登录响应给出 access_token、expires_at_ms、device_id、username。
- group_id、friend_request_id、invitation_id、attachment_id 一律为 **32 位小写十六进制字符串**（服务端消息 server_msg_id 为正整数）；绝不要把页面序号或昵称当作资源 ID。
- 时间戳 created_at_ms / since_ms / expires_at_ms / updated_at_ms 是毫秒；前端自行转本地显示。
- 除明确说明之外，POST/PATCH/DELETE 使用 JSON。没有“操作成功了”的假兜底：2xx 才表示服务端接受；4xx/5xx 显示错误并保留操作状态。
- 错误：400 参数错误；401 会话无效/过期（清理内存 token，回登录页）；403 无权限；404 对象不存在或对当前用户不可见；409 已是好友/群成员、申请已处理或幂等冲突；415 不支持的附件格式；429 限速/忙；5xx 服务端失败。**404 也可能是故意隐藏无权访问的记录。**
- 密码和 Bearer token 不要写进 Git、截图、日志、URL、图片 src 或本地明文缓存。现有 social-client.ts token 仅内存保留，刷新页面后需要重新登录；**自动续期、受保护的持久登录尚未实现**。
- **生产边界**：当前 Rust 测试二进制只绑定 127.0.0.1，本分支没有可供手机使用的正式 HTTPS 部署。需由后端团队另行提供已审查的 HTTPS 网关、真实测试账号、设备端可达域名/CORS 配置。不要直接将实验 Rust 监听端口映射公网。

## 2. 好友：添加 / 审核 / 列表

| 用途 | 方法 + 路径 | JSON 请求体 | JSON 响应体（主要字段） |
| --- | --- | --- | --- |
| 发送好友申请 | POST /api/v1/friend-requests | {"recipient_id":"bob","message":"你好"} | {"id":"32位hex","state":"pending"} |
| 收到/发出的待处理申请 | GET /api/v1/friend-requests | 无 | {"incoming":[FriendRequest],"outgoing":[FriendRequest]} |
| 同意/拒绝好友申请 | POST /api/v1/friend-requests/{id}/response | {"decision":"accept"} 或 {"decision":"reject"} | {"state":"accepted\|rejected","username":"alice"} |
| 好友列表 | GET /api/v1/friends | 无 | {"friends":[{"username":"bob","since_ms":...}]} |

FriendRequest：{"id":"hex","username":"对方用户名","message":"附言","state":"pending","created_at_ms":整数}。incoming 为对方申请加我，outgoing 为我发出的待处理申请。

**流程**：Alice 请求 Bob → Bob 查询 incoming → Bob accept → 双方 GET /friends 可见彼此。客户端不能在发送申请时直接将关系显示成“已是好友”。重复的同向 pending 申请返回同一 ID；已是好友返回 409；双方交叉申请时应先处理 incoming；不能加自己。对方可以在账号偏好中关闭好友申请，服务端将返回 403。审核接口只能由接收者处理，重复提交同一结果可幂等；相反结果会 409。

**暂缺**：独立的用户关键词搜索/用户目录、二维码用户解析和黑名单 API 在这份 Rust 源码中没有对应接口。UI 可以输入**准确 username** 发申请，不得假装搜索 API 已存在。

## 3. 群聊：创建 / 查群 / 管理成员 / 退出

| 用途 | 方法 + 路径 | 请求体 | 响应 |
| --- | --- | --- | --- |
| 创建群聊 | POST /api/v1/groups | {"name":"项目讨论组"} | HTTP 201 + {"id":"群hex","name":"项目讨论组","owner":"alice"} |
| 我的群聊 | GET /api/v1/groups | 无 | {"groups":[{"id","name","owner","unread_count","read_through_id"}]} |
| 群详情 | GET /api/v1/groups/{group_id} | 无 | {"id","name","owner","announcement","updated_at_ms"} |
| 群成员 | GET /api/v1/groups/{group_id}/members | 无 | {"members":[{"username":"alice","role":"owner"},{"username":"bob","role":"member"}]} |
| 群主直接加成员（管理接口） | POST /api/v1/groups/{group_id}/members | {"username":"bob"} | HTTP 204 |
| 退出群 / 群主踢成员 | DELETE /api/v1/groups/{group_id}/members/{username} | 无 | HTTP 204 |
| 修改群名或公告 | PATCH /api/v1/groups/{group_id} | {"name":"新群名","announcement":"群公告"}（至少一字段） | 更新后的群详情 |
| 转让群主 | POST /api/v1/groups/{group_id}/ownership | {"new_owner":"bob"} | 服务端返回群主转让结果 |

**权限**：创建群后创建者是 owner。只有群成员可以看详情、成员、消息；只有 owner 可以修改群资料、直接加/踢人、创建群邀请、转让群主。普通成员只能 DELETE 自己实现退群。**群主不能直接退出自己建立的群**，必须先转让群主。群名称 1–128 UTF-8 字节；群公告最多 2000 字节。

**历史可见性**：新成员加入后仅可读取 joined_after 之后的群消息；退群后不应继续展示后台拉取的群消息。不能简单从 ID=0 拉全群历史。

## 4. 申请入群（需要群主审核）

| 用途 | 方法 + 路径 | 请求体 | 响应 |
| --- | --- | --- | --- |
| 申请加入指定群 | POST /api/v1/group-join-requests | {"group_id":"群hex"} | {"id":"申请hex","state":"pending"} |
| 群主待审核 + 我发出的记录 | GET /api/v1/group-join-requests | 无 | {"incoming":[...],"outgoing":[...]} |
| 群主同意/拒绝 | POST /api/v1/group-join-requests/{request_id}/response | {"decision":"accept"} 或 {"decision":"reject"} | {"group_id":"群hex","state":"accepted\|rejected"} |

incoming 元素：id、group_id、group_name、username（申请人）、created_at_ms。outgoing 元素：id、group_id、group_name、state、created_at_ms（最多显示最近 50 条）。

**流程**：输入已有 group_id → 申请 → 群主看到 incoming → 群主 accept → 申请人再次 GET /groups 看见该群，再 GET /groups/{id}/members 和消息。已经是成员返回 409；同一人同一群的待处理申请返回已有 ID。**目前没有公共群搜索、按名称发现、公开群列表接口**，所以“搜索加入群”页面先用准确 group_id / 受控邀请入口；公开搜索需后端新增协议。

## 5. 群主邀请入群（受邀人确认）

| 用途 | 方法 + 路径 | 请求体 | 响应 |
| --- | --- | --- | --- |
| 群主发送邀请 | POST /api/v1/groups/{group_id}/invitations | {"username":"bob"} | {"id":"邀请hex","state":"pending"} |
| 查询我待处理的邀请 | GET /api/v1/group-invitations | 无 | {"invitations":[{"id","group_id","group_name","owner","created_at_ms"}]} |
| 接受或谢绝邀请 | POST /api/v1/group-invitations/{invite_id}/response | {"decision":"accept"} 或 {"decision":"decline"} | {"group_id":"群hex","state":"accepted\|declined"} |

**注意差异**：好友申请、群加入申请用 reject；群邀请用 **decline**。不要把 accept/reject 直接复用到群邀请。重复待处理邀请会复用 ID；已是成员会 409。加入后刷新群列表、成员列表、聊天列表。

**直接加群**（第 3 节 POST /members）与**邀请确认**（本节）是不同服务端操作；普通用户的产品流程优先用邀请确认，不要绕过受邀人意愿调用群主直接加人接口。

## 6. 群消息 / 同步 / 未读

| 用途 | 方法 + 路径 | 请求体或查询 | 响应主要字段 |
| --- | --- | --- | --- |
| 发送群文字/附件/回复 | POST /api/v1/groups/{id}/messages | {"client_msg_id":"gc-...","body":"大家好","attachment_id":"可选hex","reply_to_id":可选数字} | {"server_msg_id":整数,"duplicate_retry":bool} |
| 群聊历史分页 | GET /api/v1/groups/{id}/messages?limit=100&before=N | limit=1..100；before 可选 | {"messages":[...],"next_before":数字或null} |
| 查单条群消息 | GET /api/v1/groups/{id}/messages/{message_id} | 无 | GroupMessage 对象 |
| 多设备群同步 | GET /api/v1/groups/{id}/sync?limit=100 | limit=1..100 | {"ack_cursor":数字,"read_through_id":数字,"messages":[...],"has_more":bool} |
| ACK 群消息 | POST /api/v1/groups/{id}/acks | {"server_msg_id":整数} | {"ack_cursor":整数} |
| 标记群已读 | POST /api/v1/groups/{id}/read | {"server_msg_id":整数} | {"read_through_id":整数} |

GroupMessage：{"server_msg_id":123,"sender_id":"alice","client_msg_id":"gc-...","body":"大家好","created_at_ms":..., "attachment":null}；有附件时 attachment 为第 8 节元数据；回复时可有 reply_to_id。

**消息规则**：client_msg_id 在同一群、同一发送人作用域下用于断网重试幂等；相同 ID 相同内容再次提交返回 duplicate_retry=true，不允许改消息内容后复用 ID。成员身份必须有效、原有消息不越过 joined_after 门槛。先从 GET history 按最新页渲染；顶部滚动再按 next_before 加载历史。多设备同步页被客户端真正处理后，再 ACK 最后已投递的 ID；ACK 不能越过服务端已投递水位。**ACK 与 read 是两个不同状态：收到 ≠ 用户已读。**

## 7. 私聊 / 会话列表 / 离线同步

| 用途 | 方法 + 路径 | 请求体或查询 | 响应 |
| --- | --- | --- | --- |
| 发送私聊 | POST /api/v1/messages | {"recipient_id":"bob","client_msg_id":"gc-...","body":"你好","attachment_id":"可选","reply_to_id":可选} | committed receipt（server_msg_id、duplicate_retry 等） |
| 私聊历史 | GET /api/v1/conversations/{peer}/messages?limit=100&before=N | limit 1..100 | {"peer":"bob","messages":[...],"next_before":数字或null} |
| 单条私聊 | GET /api/v1/conversations/{peer}/messages/{message_id} | 无 | 该消息对象 |
| 会话摘要 | GET /api/v1/conversations?limit=100 | 可按 before 分页 | {"conversations":[...],"next_before":数字或null,"read_state_version":整数} |
| 私聊已读 | POST /api/v1/conversations/{peer}/read | {"server_msg_id":整数} | 已读状态 |
| 离线/设备同步 | GET /api/v1/sync?limit=100 | 支持 policy 等实验参数 | ack_cursor、messages、has_more 等 |
| 同步 ACK | POST /api/v1/acks | {"server_msg_id":整数} | ack_cursor |
| 设备会话 | GET /api/v1/session | 无 | username、device_id、expires_at_ms |
| WebSocket 通知 | GET /api/v1/live | WebSocket upgrade + Bearer 身份 | 在线“有更新”通知，随后仍需 HTTP 拉历史 |

私聊消息 body 可为空**仅当有 attachment_id**。私聊双方可以读取对应历史。**保留原 server_msg_id 及 client_msg_id**，不要用数组序号或随机 UI key 做服务端 ID。会话历史与群历史是两个不同端点，不能混用。

## 8. 图片 / 语音 / 文件附件

| 用途 | 方法 + 路径 | 数据方式 | 响应 |
| --- | --- | --- | --- |
| 上传 | POST /api/v1/attachments?kind=image&filename=photo.png | **原始二进制 body**，Content-Type: image/png，带 Bearer | HTTP 201 + 附件元数据 |
| 下载 | GET /api/v1/attachments/{id} | Bearer，返回 application/octet-stream | 二进制字节 |

附件元数据：{"id":"32位hex","filename":"photo.png","kind":"image","content_type":"image/png","size_bytes":12345}。

- 最大 **5 MiB**，不能用 multipart/form-data，也不能先上传为 base64 字符串。
- image：image/jpeg、image/png、image/gif、image/webp；voice：audio/ogg、audio/mpeg、audio/mp4、audio/wav、audio/webm、audio/aac；file 支持普通附件。
- 上传成功后，取服务端 id 用 POST /messages 或 POST /groups/{id}/messages 的 attachment_id **真正发送消息**。仅上传文件还没有发给对方。
- 下载接口依据附件被引用的聊天关系、群成员和上传者身份检查授权。不要将带 token 的 URL 放到图片 src，也不要绕过下载接口使用公开直链。
- 新 UI 在 H5/Android/iOS 上分别处理原生相册权限、麦克风录音编码、二进制上传以及安全释放本地 Blob URL。**H5 通过不等于 iOS/Android 真机已通过**。

## 9. 其他现有后端接口（全局对接地图）

### 账号与资料

| 方法 | 路径 | 用途 / 请求关键字段 |
| --- | --- | --- |
| POST | /api/v1/register | {"username","password"}；201 |
| POST | /api/v1/login | {"username","password","device_id":可选}；200 返回 access_token |
| POST | /api/v1/logout | 当前设备登出；204 |
| GET | /api/v1/session | 当前会话状态 |
| GET / POST | /api/v1/profile/me | 个人资料查询/修改，更新请求 {"display_name","bio","region","avatar_id":可选,"clear_avatar":可选} |
| GET / POST | /api/v1/account/preferences | 查询/保存 allow_friend_requests、notify_friend_requests、notify_group_invites（bool） |
| GET | /api/v1/account/devices | {"devices":[{"device_id","expires_at_ms","current"}]} |
| DELETE | /api/v1/account/devices/{id} | 撤销其他设备会话 |
| POST | /api/v1/account/devices/revoke-others | 批量撤销其他设备 |
| POST | /api/v1/account/password | {"old_password","new_password"} |

### 收藏与朋友圈

| 方法 | 路径 | 用途 / 请求 |
| --- | --- | --- |
| GET / POST | /api/v1/favorites | 收藏列表；新增 {"kind":"moment\|dm\|group","reference_id":"...","group_id":群收藏时必需} |
| DELETE | /api/v1/favorites/{id} | 取消收藏 |
| GET / POST | /api/v1/moments | 好友可见动态；发表 {"body":"...","image_ids":["hex"]} |
| GET | /api/v1/moments?mine=1 | 仅我的动态 |
| POST | /api/v1/moments/{id}/like | {"liked":true/false} |
| POST | /api/v1/moments/{id}/comments | {"body":"评论"} |
| DELETE | /api/v1/moments/{id} | 删除自己的动态 |

### 一对一实时通话信令

| 方法 | 路径 | 用途 / 请求 |
| --- | --- | --- |
| POST / GET | /api/v1/calls | 发起 {"callee":"bob","media":"voice\|video","request_id":"唯一请求ID"} / 查询通话 |
| GET | /api/v1/calls/{id} | 通话详情 |
| POST | /api/v1/calls/{id}/actions | {"action":"accept\|reject\|cancel\|hangup"} |
| POST | /api/v1/calls/{id}/signals | {"request_id":"唯一ID","kind":"offer\|answer\|ice","payload":{...}} |
| GET | /api/v1/calls/{id}/signals?after=N | 按序收取 SDP/ICE 信令 |

这里只定义信令；**音频/视频媒体通过 WebRTC 传输**，不能把 Rust 通话 API 当语音视频文件下载接口。真实跨网 TURN、iOS/Android 权限和产品级 QoS 仍要独立验收。

## 10. UI 页面 → 后端对接映射（原 73 屏）

| UI 功能模块 | 源代码参考 | 必接接口 |
| --- | --- | --- |
| 注册 / 登录 / 退出 | pages/account-access.vue | register、login、logout、session |
| 通讯录 / 我的好友 | pages/chat-contacts.vue | friends、profile/me |
| 新的朋友 / 添加好友 | pages/chat-contacts.vue | friend-requests GET/POST/response |
| 群聊列表 / 新建群 | pages/chat-groups.vue | groups GET/POST |
| 搜索并申请入群 | pages/chat-groups.vue | group-join-requests POST/GET/response（按准确群 ID） |
| 邀请好友入群 / 受邀确认 | pages/chat-groups.vue | groups/{id}/invitations、group-invitations |
| 群成员 / 改群名 / 公告 / 踢人 | pages/chat-groups.vue | groups/{id} GET/PATCH、members、ownership |
| 群消息聊天窗口 | pages/chat-single.vue 或群聊 UI | groups/{id}/messages、sync、acks、read |
| 私聊和聊天列表 | pages/chat-home.vue、chat-single.vue | conversations、messages、sync、acks、read |
| 语音 / 图片 / 文件 | pages/chat-single.vue、services/media-device.ts | attachments POST/GET + 发送消息 |
| 朋友圈 | pages/moments.vue | moments 及 like/comments |
| 账号资料 / 偏好 / 设备 | pages/app-sections.vue | profile/me、account/preferences、account/devices |
| 实时语音 / 视频通话 | pages/app-sections.vue、services/media-device.ts | calls / actions / signals + WebRTC |

**一条主要集成原则**：新版 UI **复用协议与社交 API 封装**，不强制复刻旧版视觉。若新版 UI 使用另一状态管理架构，可在 adapter 层调用以上 API，不应在页面到处拼请求 URL 或保存 token。

## 11. 直接可运行的请求例子

下面仅是接口示例，所有占位符由后端提供测试网关及登录结果替换，**不提供真实 token/账户**：

~~~http
POST /api/v1/friend-requests
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{"recipient_id":"bob","message":"我是 Alice"}
~~~

~~~http
POST /api/v1/friend-requests/REQUEST_HEX/response
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{"decision":"accept"}
~~~

~~~http
POST /api/v1/groups
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{"name":"GlobalChat 工作群"}
~~~

~~~http
POST /api/v1/group-join-requests
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{"group_id":"GROUP_HEX"}
~~~

~~~http
POST /api/v1/groups/GROUP_HEX/messages
Authorization: Bearer ACCESS_TOKEN
Content-Type: application/json

{"client_msg_id":"gc-unique-0001","body":"欢迎入群"}
~~~

## 12. 给原 UI 开发人员的工作清单

1. 在 UItest 的**自己的功能分支**读取这份参考及 social-client.ts；不要将本次 reference/ 目录当作新 UI 设计的可直接发布产物。
2. 优先打通登录（Alice/Bob 两真实账号），对接好友申请发送→对方审批→双方好友列表，严格检查 2xx 响应。
3. 完成创建群→申请加入→群主审批→入群后群成员可见；再做邀请→受邀确认；不要用“直接加成员”假装群邀请。
4. 完成双账号群聊：Alice 发送→Bob 查询消息→Bob 回复→Alice 读取；未读、已读、离线重新登录恢复、附件收发逐项验证。
5. 加入 401/403/404/409/415、断网、超时、重复提交、群外用户读消息和跨账号下载文件的失败用例。
6. 对目前没有的用户目录、公开群搜索、黑名单、群头像、生产推送与多端安全 token 刷新，向**后端开发者**提出新增接口需求，在确认前用 UI 的“未接通”状态展示，**不得伪造“已成功”**。
7. GitHub PR 必须附真正产品截图、运行日志和 Rust 请求证据，标注是浏览器 H5、Android 还是 iOS；任何测试账号、token、数据库禁止上传。

## 13. 需要与后端开发人员统一的事项

- **API 环境**：提供经过审查、设备可达的 HTTPS 测试域名，而不是 https://example.invalid 或公开的 127.0.0.1。
- **版本锁定**：以上以 WeChat commit 9a22d8b... 为准，接口稳定性与错误响应内容在联调前再冻结。
- **搜索缺口**：新增 GET /api/v1/users?keyword=... 和 GET /api/v1/groups/discover?... **仅为建议，不是已实现接口**；需后端正式定稿之后才能对接。
- **通知缺口**：WebSocket /api/v1/live 目前是通知有更新后由客户端重新拉取；与完整即时消息推送、群动态推送和移动推送不是一回事。
- **鉴权与隐私**：确认 HTTPS 代理、WebSocket token 处理、过期刷新、速率限制、文件配额、访问控制、账号敏感操作二次验证、CORS 等上线要求。
- **存储**：SQLite 持久化与恢复已做实验性测试，但不可据此认为新的 UItest H5 已连接长期运行的永久数据库；正式部署和迁移单独处理。

---

**原始后端权威参考**（以代码为准）：

- [好友与群申请 social.rs](https://github.com/trade3403/wechat/blob/9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e/globalchat-rust-server-test/src/social.rs)
- [群消息与成员 groups.rs](https://github.com/trade3403/wechat/blob/9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e/globalchat-rust-server-test/src/groups.rs)
- [群邀请 group_invites.rs](https://github.com/trade3403/wechat/blob/9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e/globalchat-rust-server-test/src/group_invites.rs)
- [群管理 group_admin.rs](https://github.com/trade3403/wechat/blob/9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e/globalchat-rust-server-test/src/group_admin.rs)
- [账号 auth.rs](https://github.com/trade3403/wechat/blob/9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e/globalchat-rust-server-test/src/auth.rs)
- [图片与音频附件 attachments.rs](https://github.com/trade3403/wechat/blob/9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e/globalchat-rust-server-test/src/attachments.rs)
- [账号收藏设备 account_features.rs](https://github.com/trade3403/wechat/blob/9a22d8bf4169b6d16ae120627ba6b7d1b251ea3e/globalchat-rust-server-test/src/account_features.rs)
