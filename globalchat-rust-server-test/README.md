# GlobalChat Rust Server Test

> **实验服务器。当前客户端未接入，也不应连接。**
>
> 服务端只绑定 `127.0.0.1`，拒绝非本机监听地址；health 响应明确返回
> `client_integrated: false`、`client_integration_status: not_connected` 和
> `protocol_stable: false`。没有修改现有客户端仓库或客户端配置。

## 当前实现

- Rust HTTP 服务，测试专用 `/test/v1/messages` 路径。
- SQLite WAL、`synchronous=FULL`，写入事务提交后才确认。
- 通过 `(sender_id, client_msg_id)` 唯一约束实现重试去重。
- 同一个幂等 ID 携带不同接收人或正文时返回冲突，避免误吞新内容。
- 每台设备有独立持久化的确认游标；设备间同步互不推进游标。
- 未确认的消息会在下一次同步中重放；已确认游标在服务重启后保留。
- 每台设备持久化 `ack_cursor` 与 `delivered_through` 水位；ACK 不能越过该设备已同步返回的连续消息范围，重复 ACK 幂等。
- 新同步页只更新一条设备水位记录，不再为页内每条消息单独写投递标记；旧数据库启动时会从旧投递标记迁移水位。
- Rust 单元测试覆盖消息去重、ACK 重放、设备隔离、拒绝越过投递水位的 ACK，以及旧数据库水位迁移。
- HTTP 整合测试覆盖两设备分页/重启恢复、重复与迟到 ACK、同步期间新增消息，以及未送达消息 ACK 拒绝。

它还不是可供用户使用的生产聊天服务：目前没有账号认证、TLS、WebSocket、群聊、加密、推送、速率限制或多进程数据库并发设计；接口和数据结构也尚未冻结。

## 启动

需要 Rust stable 和 Cargo：

```bash
cargo test
cargo run -- --listen 127.0.0.1:8787 --db ./data/globalchat-test.sqlite3
```

端到端测试会自行启动并停止临时服务：

```bash
python3 scripts/smoke_test.py
python3 scripts/multi_device_sync_test.py
python3 scripts/multi_device_scale_test.py
```

多设备一致性场景覆盖两台设备独立分页、全局消息 ID 有间隔、同步期间到达的新消息、重复/较旧 ACK、拒绝确认未投递消息，以及一台设备 ACK 已提交、另一台仍有未确认页时强制重启。`multi_device_scale_test.py` 会让 8 台和 16 台设备并发补齐同一离线队列，检查每台设备消息顺序、完整集合、游标独立性和重启持久性；默认 3000 条消息，可用 `GLOBALCHAT_SCALE_MESSAGES`、`GLOBALCHAT_SCALE_DEVICES` 和 `GLOBALCHAT_SCALE_BATCH` 调整。

同负载补发策略对照（固定批量与 backlog-age adaptive）：

```bash
python3 scripts/scheduler_compare.py
```

默认做 3 轮随机顺序对照，分别使用均匀分布和 80/20 倾斜分布（一个设备收到 80% 消息）：每轮生成 6000 条消息并分到 12 个设备，比较固定每页 100 条，以及 adaptive 上限 128/256/500 条。逐设备核对消息集合，报告各指标中位数和每轮原始值；指标包括积压清空时间、调用 P50/P95、sync/ACK 调用数、设备完成时间差、排空阶段 CPU 和峰值 RSS。结果只适用于本次 runner/负载，不能单独证明普遍性能优势。可用 `GLOBALCHAT_SCHEDULER_MESSAGES`、`GLOBALCHAT_SCHEDULER_DEVICES`、`GLOBALCHAT_SCHEDULER_WRITERS`、`GLOBALCHAT_SCHEDULER_REPEATS` 调整规模。客户端可通过 `/test/v1/sync?...&policy=fixed|adaptive` 选择实验策略；默认仍是固定批量。

adaptive 策略以待补积压量平方根控制批大小，并按最老待补消息年龄提高服务量，年龄增益封顶 5 倍，批大小受请求上限约束。它是实验性策略，尚不能声称算法原创或性能优于其他系统。

## 设备投递水位压缩

同步事务曾对每页 N 条消息逐条写 N 个投递标记。现在在同一 SQLite 事务内更新每台设备的 `delivered_through` 最大连续投递 ID，将投递确认元数据写入由 O(N) 降到 O(1) 行更新。由于页查询按该收件人的消息 ID 顺序读取从 ACK 游标开始的前缀，客户端 ACK 只有在不超过已持久化水位时才接受；旧版本数据库会迁移已有标记，保留未确认范围。ACK 水位单测和旧库迁移单测都在 CI 中执行。

实时消息与离线补发竞争测试：

```bash
python3 scripts/realtime_contention_test.py
```

默认先持久化 3000 条离线消息，再让 4 个并发写入线程共发送 400 条实时消息，同时让一个设备补齐离线队列。固定每批 100 条、自适应上限 128/256 各重复 3 次并随机化策略顺序。报告实时写入 ACK 的 P50/P95/P99、离线清空时间、调用数和资源；逐条校验实时入库集合及离线投递集合。可用 `GLOBALCHAT_CONTENTION_OFFLINE`、`GLOBALCHAT_CONTENTION_REALTIME`、`GLOBALCHAT_CONTENTION_WORKERS`、`GLOBALCHAT_CONTENTION_REPEATS` 调整规模。该负载仅测本机单进程 SQLite 竞争。

并发崩溃恢复基线（默认 600 条消息、12 个并发请求线程）：

```bash
python3 scripts/fault_load_test.py
```

它会在并发写入期间强制终止服务进程，重启后用同一批幂等 ID 重试，核对每个收件人的消息集合、唯一性和顺序。可用 `GLOBALCHAT_LOAD_MESSAGES`、`GLOBALCHAT_LOAD_CONCURRENCY` 调整规模。耗时只代表该次 runner 的基线，不是与其他服务器的性能对比。

本地健康检查：

```bash
curl http://127.0.0.1:8787/healthz
```

健康检查应返回 `client_integrated:false`、`client_integration_status:not_connected`、`protocol_stable:false`。

## 测试 API

发送一条消息：

```bash
curl -X POST http://127.0.0.1:8787/test/v1/messages \
  -H 'content-type: application/json' \
  -d '{"sender_id":"alice-test","recipient_id":"bob-test","client_msg_id":"tx-001","body":"hello"}'
```

相同请求重发应返回相同 `server_msg_id` 和 `duplicate_retry:true`，数据库只保存一条。相同 ID 携带不同正文会返回 HTTP 409。

设备同步（读取当前设备 ACK 游标之后的消息）：

```bash
curl 'http://127.0.0.1:8787/test/v1/sync?recipient_id=bob-test&device_id=device-a&limit=100'
```

确认已处理的最后一条消息：

```bash
curl -X POST http://127.0.0.1:8787/test/v1/acks \
  -H 'content-type: application/json' \
  -d '{"recipient_id":"bob-test","device_id":"device-a","server_msg_id":1}'
```

确认前重复调用 `/sync` 会重放未确认消息；不同设备拥有独立游标。只有该设备此前从 `/sync` 收到的消息才能确认。

这是仅供本机开发者验证的测试接口。不要把端口转发到公网，也不要填入真实账号或聊天内容。

## 当前阶段与下一步

此项目与 Flutter 客户端分离，客户端不能接入。当前已具备最小单机消息持久化和设备级离线续传基础。多设备单队列扩展压测已加入 CI；下一阶段根据 8/16 设备实测结果调整并发与积压规模，并在长时间断线和重复请求下继续验证可靠性。补发策略仍需同负载多轮复测。

## 2026-11-22 多轮批量上限与负载倾斜对照

在 6000 条消息、12 个设备、均匀与 80/20 倾斜两种分布下，每种策略各做 3 轮随机顺序测试。24 组都逐设备核对了消息 ID 集合，丢失和重复投递均为 0。

- 均匀负载：adaptive 上限 128 的积压清空中位数 0.685 s，固定 100 条为 0.699 s；但 P95 为 13.021 ms，高于固定基线的 9.110 ms。
- 80/20 倾斜负载：adaptive 上限 128 的清空中位数 0.784 s，固定基线为 0.998 s；P95 分别为 13.450 ms 和 15.065 ms。
- 上限 256/500 的清空速度和调用数更好，但 P95 明显上升。

因此 adaptive 目前保持 opt-in，不能据此宣称普遍性能提升。设备完成时间差受人为不均匀队列大小影响，不单独代表饥饿。完整数据、测试条件与限制见 [`results/scheduler_cap_sweep_20261122.json`](results/scheduler_cap_sweep_20261122.json)。测试仍是单机 loopback 拉取补发，不代表手机网络或多节点生产环境。

## 2026-11-22 投递水位优化结果

新版本把离线同步每页的投递标记从逐条插入改为设备水位更新。云端验证通过：9 项 Rust 单测、Clippy、HTTP 冒烟、强杀恢复，以及 24 组批量对照和 9 组实时/离线并发对照均通过。

先前在 3000 条离线积压、同时注入 400 条实时消息、4 个实时写入线程、每策略 3 轮的水位版并发测试中，adaptive_128 的中位离线清空时间为 0.351 s，实时 ACK P95/P99 为 7.353/12.285 ms；adaptive_256 为 0.229 s 和 7.009/7.943 ms。两者各轮都验证实时入库与离线投递集合完整，丢失和重复均为 0。

这只是水位版的运行基线；前后两次 CI 是分开的运行，不能据此归因于水位优化。为了验证优化本身，下一轮使用随机交错的 legacy/watermark 配对 A/B：相同策略、相同负载、独立数据库、逐条校验消息集合，并记录每对差值。完整的先前数据及限制见 [`results/realtime_contention_watermark_20261122.json`](results/realtime_contention_watermark_20261122.json)。这说明该优化减少了离线同步事务中的逐消息回执写入，但其性能增量须以配对 A/B 结果为准；本地实验仍不足以证明普遍性能优势或理论原创性。

## License

Apache-2.0. See [LICENSE](LICENSE).

## 2026-11-22 回执模式配对 A/B

在同一 CI runner 上随机交错运行 legacy 逐消息回执与 watermark 设备水位两种模式；每个试验使用新 SQLite 数据库。每组负载为 3000 条离线消息、并发写入 400 条实时消息（4 个线程），覆盖 fixed_100、adaptive_128、adaptive_256 三种同步批量策略，各 3 轮，共 18 组。所有组均核对完整消息 ID 集合，丢失、重复离线投递均为 0。CI 全部通过：格式、Rust 单测、Clippy、HTTP 冒烟、并发强杀恢复、调度对照和本项 A/B。

| 策略 | Legacy 清空中位数 | Watermark 清空中位数 | Legacy 实时 P95/P99 | Watermark 实时 P95/P99 |
|---|---:|---:|---:|---:|
| fixed_100 | 0.484 s | 0.399 s | 9.692 / 15.208 ms | 7.384 / 9.390 ms |
| adaptive_128 | 0.609 s | 0.334 s | 17.682 / 21.637 ms | 7.498 / 16.269 ms |
| adaptive_256 | 0.334 s | 0.229 s | 12.328 / 15.360 ms | 7.342 / 8.562 ms |

9 个配对中，watermark 的离线清空时间都更短，实时 P99 都更低；实时 P95 有 1 组略高。以每策略仅 3 轮的中位数看，固定批量 100 下清空时间约低 18%，adaptive_128 约低 45%，adaptive_256 约低 31%。peak RSS 没有呈现一致下降。结果支持该负载下减少逐条回执写入能改善吞吐/并发延迟，但样本量小，仍需更多轮次和不同消息规模复测；它不是生产或多机性能结论。完整逐轮数据及配对差值见 [`results/receipt_mode_paired_ab_20261122.json`](results/receipt_mode_paired_ab_20261122.json)，CI 记录见 [run 44983655975](https://github.com/chengzi1994999/wechat/actions/runs/44983655975)。

## 2026-11-22 多设备游标与重启恢复验证

CI 整合测试通过：两台设备分别收到并确认 11 条收件人消息；B 设备在强杀前未确认的 4 条消息在重启后按预期重放，最终两台设备的唯一消息集合都完整，消息丢失和非预期重复均为 0。测试还覆盖全局消息 ID 间隔、分页期间到达的新消息、重复及较旧 ACK、未投递消息 ACK 返回 HTTP 409，以及已提交游标在服务重启后保留。该结果仅证明当前 loopback、单进程 SQLite 测试场景下的行为。逐项记录见 [`results/multi_device_sync_20261122.json`](results/multi_device_sync_20261122.json)，CI 运行见 [run 44986394698](https://github.com/chengzi1994999/wechat/actions/runs/44986394698)。

## 2026-11-22 8/16 台设备同队列并发压测

CI 在同一 loopback 单进程服务中，分别让 8 台和 16 台设备并发补齐同一账号的 3000 条离线消息，每页 100 条。两个场景合计验证 72,000 次设备消息投递；每台设备均按序收到完整的 3000 条消息，丢失和重复均为 0；重启后每台设备游标仍指向队列末尾，未产生额外消息。

| 并发设备数 | 全部设备补齐用时 | 跨设备中位请求 P95 | 跨设备中位请求 P99 | 服务峰值 RSS |
|---:|---:|---:|---:|---:|
| 8 | 0.843 s | 19.391 ms | 100.254 ms | 9436 KiB |
| 16 | 2.343 s | 63.391 ms | 424.160 ms | 9712 KiB |

随着设备从 8 增至 16，消息完整性保持通过，但请求尾延迟明显上升。当前 `AppState` 使用全局 `Mutex<Connection>`，所有设备的 SQLite 操作会争用同一把锁；这与观测到的排队延迟相符，是下一步优先检查的热点。此压测是一次 runner 上的合成基线，不代表生产容量或多节点结果。逐设备数据见 [`results/multi_device_scale_20261122.json`](results/multi_device_scale_20261122.json)，CI 运行见 [run 44987704313](https://github.com/chengzi1994999/wechat/actions/runs/44987704313)。

## 数据库锁等待诊断

`GET /test/v1/diagnostics` 返回 send/list/sync/ack 四类操作的调用次数、连接互斥锁累计/最大等待时间，以及拿锁后的累计/最大持有时间；`POST /test/v1/diagnostics` 清零计数器。8/16 台设备压力脚本在预置数据后清零计数，只统计同步与 ACK 阶段。锁持有时间包括当前临界区内的 SQLite 操作和 Rust 处理，不能单独解释成纯 SQL 执行时间；此数据用于判断锁排队是否显著，之后再决定是否细分事务计时或调整连接结构。诊断接口仅供 loopback 测试使用。

通过的 CI run #33（[`35247a6`](https://github.com/chengzi1994999/wechat/actions/runs/44994288233)）中，8 台设备的 sync+ACK 累计 mutex 等待/持有时间为 3.896/0.700 秒（488 次锁操作，平均等待约 8.0 ms）；16 台为 21.044/1.550 秒（976 次，平均等待约 21.6 ms）。16 台场景的零丢失、零重复和重启游标检查均通过。等待时间是并发请求的累计值，不是墙钟时间；结果来自一次合成 runner 测量。

## SQLite 单连接与连接池 A/B

服务器可通过 `--db-connections N` 选择连接数，默认 `1` 是原有单连接互斥锁基线；`N>1` 时使用 N 个独立 SQLite 连接和 round-robin 选择，每个连接由自己的 mutex 保护。所有连接共用同一 WAL 数据库，保留 `synchronous=FULL`，并配置 5 秒 SQLite busy timeout。多连接模式是实验比较，不作为默认生产配置。

`scripts/multi_device_scale_test.py` 默认对 8/16 台设备分别跑 1 连接与 4 连接，比较补齐时间、设备请求 P95/P99、锁等待、CPU/RSS，并对每个模式重新验证零丢失/零重复和服务重启后的 ACK 游标。可用 `GLOBALCHAT_DB_CONNECTIONS` 调整连接数组。注意：连接池会减少应用层 mutex 排队，但 SQLite 的写事务仍由数据库串行化；SQLite busy 等待被计入锁持有时长。因此结论以端到端请求延迟和吞吐为主，不能只看 mutex 等待下降。
