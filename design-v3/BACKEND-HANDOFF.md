# GlobalChat 前端对接入口

本分支整合登录与账号流程、单聊、四个主导航页、群聊管理、好友与音视频、消息工具、个人中心和其余状态页。页面改动通过 `design-v3/prepare.sh` 复制并应用到 `design-v3/.app/src`。对接改动应落在 Git 跟踪的源码或覆盖层，重新执行准备脚本会覆盖生成目录。

## 本地启动

在仓库根目录执行：

```bash
npm --prefix original/apps/globalchat_uniapp ci
bash design-v3/prepare.sh
VITE_GLOBALCHAT_API_ORIGIN=https://YOUR-TEST-HOST npm --prefix design-v3/.app run dev:h5
```

把示例域名换成团队提供的 HTTPS 测试服务根地址。不要在地址里加 API 路径。公开 CI 使用演示数据。凭据由应用登录流程取得，使用独立测试账号。

## 接口和验收

- 客户端请求封装见 [social-client.ts](../original/apps/globalchat_uniapp/src/services/social-client.ts)。
- [Rust 接口参考与对接任务](https://github.com/trade3403/UItest/pull/6) 记录现有端点和暂缺能力，联调以实际测试服务为准。
- [高清截图索引](evidence/hd-gallery/README.md) 记录各批对照画面及其源码提交。
- 联调用两套账号验证注册登录、好友申请与审核、单聊及群消息、附件、朋友圈和一对一通话。相机、麦克风和通话连通性需在设备端测试。
- 短信验证码、找回密码、部分偏好设置、黑名单和多人通话等界面仍可能处于演示状态。界面可打开不能证明相关后端端点已接入。
