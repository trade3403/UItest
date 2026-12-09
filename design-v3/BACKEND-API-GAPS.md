# GlobalChat 后端待补接口清单

本文件给后端实现与前端联调使用。所有 URL 均相对于团队提供的 HTTPS 测试 Origin，统一前缀 `/api/v1`。**已有**指参考接口手册可查到，部署版本仍需确认。**提案**表示需要后端确认的契约，前端尚未把这些 URL 当成已上线接口。

## 已经在旧版实现，需要复用

已逐项比对 [旧版 UniApp `social-client.ts`](https://github.com/trade3403/UItest/blob/integration/wechat-uniapp-api-handoff-20261128/wechat-reference/apps/globalchat_uniapp/src/services/social-client.ts)。修改密码、设备列表与撤销、账号偏好和收藏均有旧客户端调用，新版缺的是这些调用与页面绑定。下面保留旧版实际 URL 和字段供移植，后端只需要确认测试部署是否包含这些端点。

## 共同约定

- 除注册、登录、验证码和恢复流程的匿名入口外，受保护接口使用 `Authorization: Bearer <access_token>`。JSON 请求标明 `Content-Type: application/json`。
- `username` 为 3–32 位小写 ASCII 字母、数字或下划线。现有注册密码按 UTF-8 计 12–256 字节。ID、权限、角色及时间均由服务端确定，时间字段使用毫秒。
- 错误建议返回 `{"error":"稳定机器码","message":"可展示说明","request_id":"排查编号"}`，具体格式以服务端确认结果为准。常见状态码为 400 参数错误、401 未认证、403 无权限、404 不存在或不可见、409 状态冲突、413 过大、429 限流。
- 列表建议返回 `items` 和可空的 `next_cursor`，具体字段见下表。权限操作需由服务端校验，避免仅靠 UI 开关。
- 短信验证码、密码、访问令牌和用户上传内容不得进入日志或截图。下面示例只描述参数名称与形状。

## P0 · 注册、密码登录及会话

| 能力 | 方法和 URL | 参数 | 成功返回 | 需核对 |
| --- | --- | --- | --- | --- |
| 注册，已有 | `POST /api/v1/register` | JSON `{username:string,password:string}` | 201，`{username:string}` | 400 非法格式或长度；409 重名；429 限流 |
| 密码登录，已有 | `POST /api/v1/login` | JSON `{username:string,password:string,device_id?:string}` | 200，`{username,access_token,expires_at_ms,device_id}` | 401 错误凭据；确认令牌格式与有效期 |
| 当前会话，参考已有 | `GET /api/v1/session` | Bearer | 200，`{username,device_id,expires_at_ms}` | 用于服务端确认会话，不能用页面缓存代替 |
| 当前设备退出，已有 | `POST /api/v1/logout` | Bearer，JSON `{}` | 204 | 退出后原令牌应失效 |
| 会话续期，提案 | `POST /api/v1/session/refresh` | 受保护的刷新凭据；具体传输方式与轮换机制由后端确认 | 200，`{access_token,expires_at_ms,device_id}` | 需先确定生命周期、吊销与客户端安全存储；现有 H5 客户端会通过 uni 存储保留会话，生产方案待审查 |

**联调环境需提供**：HTTPS 测试 Origin、允许的前端 Origin 和 CORS 策略、是否允许自助注册测试账号、接口版本与测试数据清理方式。真实测试必须用隔离账号和非生产数据。

## P1 · 账号辅助流程与设备

以下需要后端先确认是否纳入发布范围。验证码与密码恢复目前依然是演示页面。

| 能力 | 方法和 URL | 请求参数 | 成功返回 | 关键条件 |
| --- | --- | --- | --- | --- |
| 发短信验证码，提案 | `POST /api/v1/auth/sms/challenges` | JSON `{phone_e164:string,purpose:"login"或"password_reset"}` | 202，`{challenge_id,expires_in_seconds,retry_after_seconds}` | 统一匿名响应，防止账号枚举；429 带重试时间 |
| 短信登录，提案 | `POST /api/v1/auth/sms/login` | JSON `{challenge_id,code,device_id?}` | 200，`{username,access_token,expires_at_ms,device_id}` | 验证码一次性、过期失效、按设备和账号限速 |
| 找回密码，提案 | `POST /api/v1/auth/password/reset` | JSON `{challenge_id,code,new_password}` | 204 | 验证挑战用途；明确是否吊销旧会话。现有 UI 的“账号”字段需与实际手机号绑定规则对齐 |
| 修改密码，旧版已有 | `POST /api/v1/account/password` | JSON `{old_password,new_password}`；各 12–256 UTF-8 字节且不同 | 2xx，旧客户端不读取响应体 | 复用旧客户端请求，确认旧会话失效规则与失败码。 |
| MFA，待核实 | 建议 `POST /api/v1/account/mfa/enrollment` 与 `POST /api/v1/account/mfa/enrollment/{id}/verify` | 开通 `{method}`；验证 `{code}` | 201 `{id,setup_data,expires_at_ms}`；验证 200 `{enabled:true}` | 需另定义登录挑战与关闭流程；敏感材料不记录 |
| 登录设备，旧版已有 | `GET /api/v1/account/devices` | Bearer | `{devices:[{device_id:string,expires_at_ms:number,current:boolean}]}` | 旧版响应没有设备名称和最后在线时间，页面需要时可请后端另补 `label`、`last_seen_at_ms`。 |
| 撤销设备，旧版已有 | `DELETE /api/v1/account/devices/{id}`；`POST /api/v1/account/devices/revoke-others` | Bearer；单条传目标设备 ID，批量传 `{}` | 单条成功旧客户端不读取响应体；批量 `{revoked_count:number}` | 验证只能撤销自己账号的其他设备。 |
| 注销账号，提案 | `POST /api/v1/account/deletion-requests` | JSON `{reauth_proof,confirmation}` | 202，`{request_id,status}` | 先确认数据保留、取消、二次验证及审计规则 |

## P2 · 好友、消息、群与内容

| 能力 | 方法和 URL | 请求参数 | 成功返回 | 前端用途 |
| --- | --- | --- | --- | --- |
| 用户查找，提案 | `GET /api/v1/users/search` | Query `q,limit,cursor?` | 200，`{items:[{username,display_name,avatar_id?,relation}],next_cursor}` | 添加好友搜索；按隐私和屏蔽关系过滤，不能默认返回私人字段 |
| 名片二维码，提案 | `POST /api/v1/profile/me/share-code`；`POST /api/v1/profile/share-code/resolve` | 签发 `{}`；解析 `{code}` | 201 `{code,expires_at_ms}`；解析 200 `{username,display_name,avatar_id?,relation}` | 真实个人名片和扫码。使用不透明短期码，不把令牌或个人信息直接塞进二维码 |
| 黑名单，提案 | `GET/POST /api/v1/blocks`；`DELETE /api/v1/blocks/{username}` | 查询可带 `limit,cursor`；新增 `{username}` | 200 `{items:[{username,created_at_ms}],next_cursor}`；新增 201 `{username,created_at_ms}`；解除 204 | 服务端统一限制好友申请、消息等行为，制定冲突规则 |
| 全局消息与文件搜索，提案 | `GET /api/v1/search` | Query `q,type,limit,cursor?` | 200，`{items:[{kind,id,title,snippet,conversation_id?,created_at_ms}],next_cursor}` | 按当前会话权限检索，不返回不可见内容 |
| 转发，提案 | `POST /api/v1/messages/{id}/forward` | JSON `{targets:[{kind,id,client_msg_id}]}` | 200，`{results:[{id,status,message_id?,error?}]}` | 明确部分失败、重试幂等和附件引用权限 |
| 撤回、删除及表情回应，提案 | `POST /api/v1/messages/{id}/recall`；`DELETE /api/v1/messages/{id}`；`PUT/DELETE /api/v1/messages/{id}/reactions/{emoji}` | Bearer、消息 ID；删除范围需明确约定；emoji 需支持编码 | 204 或 200 `{message_id,state,updated_at_ms}` | 先确认私聊与群消息 ID 寻址、撤回时限、删除只影响自己还是所有人 |
| 群公告及成员治理，参考已有部分 | `GET/PATCH /api/v1/groups/{id}`；`POST/DELETE /api/v1/groups/{id}/members[/{username}]` | PATCH 可传 `name,announcement`；加成员传 `username` | 群详情 `{id,name,owner,announcement,updated_at_ms}`；成员操作按参考契约 | 对照 Rust 已有权限，再接入当前演示界面；开关类策略单独确认 |
| 个人偏好，参考已有 | `GET/POST /api/v1/account/preferences` | POST JSON `{allow_friend_requests:boolean,notify_friend_requests:boolean,notify_group_invites:boolean}` | 返回偏好对象；完整响应以部署契约为准 | 当前设置 UI 待绑定。已读回执、手机号发现、外观和语言等新增字段须另确认。 |
| 收藏同步，旧版已有 | `GET/POST /api/v1/favorites`；`DELETE /api/v1/favorites/{id}` | POST `{kind:"moment"或"dm"或"group",reference_id:string,group_id?:string}`，群聊需要 group_id；DELETE 传收藏 ID | GET `{favorites:[{id,kind,reference_id,group_id,saved_at_ms,content:{author,body,created_at_ms,images,attachment}}]}`；POST `{id}`；DELETE 成功不读取响应体 | 当前新版收藏页待绑定，区分收藏项 ID 与原消息 ID。 |
| 文件中心，提案 | `GET /api/v1/files` | Query `kind,limit,cursor?` | 200，`{items:[{attachment_id,filename,content_type,size_bytes,created_at_ms}],next_cursor}` | 复用已有受控附件下载；只列出当前账户可访问项 |

## P3 · 通话、支持和通知

| 能力 | 方法和 URL | 请求参数 | 成功返回 | 注意 |
| --- | --- | --- | --- | --- |
| 一对一通话记录，参考已有 | `GET /api/v1/calls`、`GET /api/v1/calls/{id}` | Bearer、记录 ID | 列表 `{calls:[CallRecord]}`；详情 `CallRecord`，字段以当前客户端类型为准 | 接到现有演示记录页，确认开始与结束时间、对方和状态是否齐全 |
| 多人通话，提案 | `POST /api/v1/group-calls`；`POST /api/v1/group-calls/{id}/join`；`POST /api/v1/group-calls/{id}/leave` | 创建 `{group_id,media,client_request_id}`；加入/离开 `{}` | 创建 201 `{call_id,state}`；加入 200 `{call_id,participants,media_session}`；离开 204 | 需要另外确定媒体拓扑、信令、成员权限和状态事件 |
| 通知与公告，提案 | `GET /api/v1/notifications`；`POST /api/v1/notifications/{id}/read`；`GET /api/v1/announcements/{id}` | 列表 Query `limit,cursor?`；其余资源 ID | 列表 `{items:[{id,type,title,body,created_at_ms,read_at_ms?,target_type?,target_id?}],next_cursor}`；已读 204；公告 200 `{id,title,body,published_at_ms}` | 好友申请、群邀请通过真实业务页处理，不从通知生成结果 |
| 客服反馈与举报，提案 | `POST /api/v1/feedback` | JSON `{category,description,attachment_ids?,target_id?}` | 201，`{ticket_id,status,created_at_ms}` | 先确认附件类型、数量、大小和数据保留规则 |
| 本地能力 | 无后端 URL | 相机与麦克风权限、空列表提示、连接状态及缓存测量 | 由平台或当前客户端返回 | 不新增形式化 API；真实重试依赖现有请求和状态处理 |

## 交付顺序

先提供 P0 测试环境和注册、登录、会话、退出的实测结果。之后优先确定 P1 的账号安全需求和 P2 中会阻塞页面的接口。每个确认后的接口请给出实际方法、URL、鉴权、请求和响应 JSON、错误状态、幂等规则及可重复的测试用例。验证结果见 [联调进度](BACKEND-PROGRESS.md)，界面入口见 [逐页对照](BACKEND-PAGE-MAP.md)。

## 当前公网部署延期项

真实认证测试已确认 `GET /api/v1/account/devices`、`GET /api/v1/account/preferences`、`GET/POST /api/v1/favorites` 返回 404（[实测日志](https://github.com/trade3403/UItest/actions/runs/46211631240/job/141186434094)）。保留前端绑定及原设计，后端升级后重新验收；修改密码与撤销设备未实测，暂不列入已上线能力。其他未提供的接口继续按上方清单维护。当前发布验收只排除明确 404 的延期模块，不把延期项算作通过。
