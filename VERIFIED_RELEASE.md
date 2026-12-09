# GlobalChat 已验收 APP 源码基线（2026-12-10）

- 产品前端源码 pin：[`a6e1a2f8a2e4f77ef9c1465f4584ed5b708db725`](https://github.com/trade3403/UItest/commit/a6e1a2f8a2e4f77ef9c1465f4584ed5b708db725)
- 本次集成目录：`design-v3/`、`original/apps/globalchat_uniapp/src/`；采用同一仓库 Git tree 原样集成，保留 main 的其他路径。没有覆盖 main 工作流，没有导入研发分支的 runner-backend 旧副本。
- 对应后端：trade3403/wechat `1e2d701b2355ea31e603af7b69236ec36baa366c`，路径 globalchat-rust-server-test。
- 已核实 CI：APP 编译 [48334704184](https://github.com/trade3403/UItest/actions/runs/48334704184)，新增类型诊断0，既有14；置顶双真机 [48433637697](https://github.com/trade3403/wechat/actions/runs/48433637697) 32/32；搜索 [48328896009](https://github.com/trade3403/wechat/actions/runs/48328896009) 42/42；撤回与删除 [48278644084](https://github.com/trade3403/wechat/actions/runs/48278644084)、[48281499072](https://github.com/trade3403/wechat/actions/runs/48281499072) 共50项。报告仅证明上述具体功能；未证明所有源码功能。现有被测构建所含保留的 PiP 等未专项验收，独立失败工作流不合入；录屏未验证，整体回归及生产部署待完成。
- 下一步：消息免打扰。开发线 feat/globalchat-group-call-client-20261207；测试与交接： [wechat main 研发状态](https://github.com/trade3403/wechat/tree/main/docs/development/real-device)（以实际 main 合并状态核实）和 [控制分支](https://github.com/trade3403/wechat/tree/test/android-ui-responsive/docs/development/real-device)。
- 用户授权规则：每个功能验收成功即集成 main、记录源码 pin、集成提交和真实 CI，不等全部功能完成；保留其他研发线；不得强推，不绕过保护。集成不等同生产上线。
