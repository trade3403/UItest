# 聊天工具与媒体验收记录

## 页面、路由与行为

- `pages/chat-directory?mode=search`：原搜索输入、最近搜索清除、分类快捷搜索和结果空状态保留。
- `pages/chat-tools?mode=settings`：原设置项、免打扰与置顶开关、查看媒体入口保留。
- `pages/chat-tools?mode=picker`：原图片选择状态、原图开关、预览、发送入口保留。
- `pages/chat-tools?mode=image`：深色预览、计数、收藏/媒体/转发/更多操作保留。
- `pages/chat-tools?mode=file`：原 PDF 元信息、打开预览和保存入口保留。
- `pages/chat-tools?mode=forward`：原联系人搜索、多选、消息引文和发送禁用条件保留。
- `pages/chat-tools?mode=media`：原媒体列表、筛选入口和文件/图片预览路由保留。

未改动 `original/` 文件或任何后端代码。演示联系人、媒体、 toast 和本地列表继续由原页面提供；生产账号和真实媒体服务未联调。

## 设计依据与复核

- 用户已确认本批构图、米白画布、森林绿操作色、细分隔线和统一字号间距；图片预览保持深色。
- 七张静态设计稿与总览位于 `design-v3/chat-tools/design-originals/`，底稿为同名 SVG；导出 PNG 为 1170 × 2532。
- OpenDesign MCP 在本执行会话没有可调用工具。已从官方 `nexu-io/open-design` 仓库读取 `redesign-existing-projects` 和 `impeccable-design-polish` 技能原文，来源提交 `556ccc524a803e5d914883d888ee7e15c46b42ce`。项目 Token / 排版/控件尺寸依据仓库 `design-v3/DESIGN.md`，对齐 390 × 844、系统字体、正文 14/22px、触控区 44px、暖白/松绿和 44px 焦点轮廓。未声称 MCP 执行或自动 OpenDesign 报告通过。
- 当前实验容器没有可执行的 Chromium；系统 Chromium 启动脚本指向不存在的浏览器文件，Playwright 下载站点返回 403，远程浏览器无法访问执行容器的 localhost。因此本地浏览器截图与浏览器脚本未能运行。已在 GitHub Actions 中配置 Chromium 安装、七路由、五宽度和交互检查；只有该工作流产生的运行截图才记作运行证据。

## 本地工程检查

- `npm --prefix original/apps/globalchat_uniapp ci`：通过。
- `bash design-v3/prepare.sh`：通过。
- `npm --prefix design-v3/.app run typecheck`：通过。
- `CI=true npm --prefix design-v3/.app run build:h5`：通过。首次未设置 `CI=true` 时，编译器的版本遥测检查调用网卡接口失败；`CI=true` 跳过该遥测后正式 H5 编译成功。构建输出对仓库中原有绝对媒体 URL 有 3 条提示，运行时从本地静态资源解析。
- 浏览器真实路由/响应式结果：GitHub Actions run [46329175697](https://github.com/trade3403/UItest/actions/runs/46329175697) 通过。七个指定路由均成功打开；320、375、390、414、768 CSS px 共 35 项无横向溢出检查通过；搜索分类、设置→媒体→PDF、附件选择→图片预览→转发三条交互路径通过；浏览器错误数为 0。运行截图为 390 × 844 逻辑尺寸、DPR 3，独立于静态稿保存于工作流 artifact `globalchat-chat-tools-h5-evidence`（ID `15336957842`，有效至 2027-02-28）。
