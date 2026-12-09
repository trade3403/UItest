# Android 原生 APK 验收准备

基线 UItest 487cd063da94dec351042cc1fd723ab9f0bbb38c；独立 Rust 后端仍在 runner-backend/，不使用公网服务器。
本分支运行真实 UniApp App 平台编译（npm run build:app），生成 WGT 而非 APK，不用 H5 WebView 壳冒充原生验收。

## 当前阻塞
- 仓库没有 DCloud Android 离线 SDK / 原生 Gradle 宿主工程。编译器锁定 @dcloudio/uni-app 3.0.0-alpha-5030720261117001，须确认匹配的 runtime，不能盲目混用其他版本。
- Android 离线打包需匹配 __UNI__47C91A2 的 DCloud AppKey、Android package name、签名证书 SHA1。凭据只能由仓库密钥或授权打包环境提供，不提交明文。
- 官方参考：https://uniapp.dcloud.net.cn/worktile/CLI.html 、https://nativesupport.dcloud.net.cn/AppDocs/download/android.html 、https://nativesupport.dcloud.net.cn/AppDocs/usesdk/appkey 。
- 当前 WebRTC 媒体实现明确是 H5 1:1 实现，不能推断 App 视频/语音通话可用；需原生媒体方案和真实测试。录音有 uni.getRecorderManager 分支，尚未设备验收。

## 拿到匹配 SDK 和签名后的验收
1. 将 WGT 资源解包到原生宿主对应 appid 的 www，配置 AppKey、测试专用包名及签名，构建 Android APK；确认 APK 签名及应用 ID。
2. GitHub Ubuntu Runner 启动 Android 模拟器和独立 Rust 服务，adb reverse tcp:8788 tcp:8788；仅测试包允许 localhost HTTP，生产包继续要求 HTTPS。
3. adb install / 启动 / UIAutomator 或 Appium 实际操作；两个独立测试账号注册、登录、好友、私聊、群聊、媒体、设备管理和收藏；服务端核对真实数据；验证重启后的历史、权限、原生录音及通话。
4. 录制实际 Android 屏幕，保留 APK、测试报告及录屏，短期 Artifact。不得将资源编译通过或 APK 安装通过等同全业务通过。

本次仅提交 App 资源构建任务，尚无 APK。

## 标准调试基座实验
采用 DCloud 官方标准基座 io.dcloud.HBuilder，不申请 GlobalChat 自有 AppKey，不重新签名。独立工作流先尝试官方 5.37 Windows 发行档案（该 URL 是基于官方版本号与命名规则的探测候选，尚未确认有效或包含 launcher），也支持仓库变量 DCLOUD_STANDARD_BASE_URL 指向官方 APK/launcher 档案。严格校验 APK 包名和签名，随后使用原生 uni-automator、Android 34 模拟器、adb reverse 连接临时 Rust 服务，尝试 UI 注册、登录与双账号消息收发，并录制 Android 屏幕。测试依赖和基座架构/版本兼容性仍需 Runner 实测，不能把标准基座等同独立发布 APK。未通过任何一步都会报告失败，不使用 H5 替代。
官方参考：https://uniapp.dcloud.net.cn/tutorial/run/run-app.html 与 https://uniapp.dcloud.net.cn/worktile/auto/uniapp-cli-project.html

## 基座下载复测
首轮 46221786180 因猜测的 HBuilderX 5.37 地址返回 HTTP 404，在 APK 下载阶段停止。改为实时读取 DCloud 官方 release.json / alpha.json 的 files 列表，支持 Windows ZIP 和 Linux TAR.GZ，只提取标准基座、记录来源与 ABI，不承诺跨版本兼容。官方索引确认存在，不代表其中一定包含基座。仍待 CI 验证。

## 基座取得后的依赖修复
Runner 46222347028 已下载 DCloud 5.38 alpha Linux 官方发行档案并提取标准 APK，包名 io.dcloud.HBuilder，签名验证成功，ABI arm64-v8a/armeabi-v7a/x86，编译器为 5.37。失败原因是 uni-automator 精确 peer Jest 27.0.4，原配置 Jest 29.7.0 触发 ERESOLVE。按 peer 版本安装在原始依赖目录，再准备 .app，避免 npm 替换 node_modules 符号链接。优先使用已成功的发行包；改用 Android 11 x86 模拟器匹配已知 ABI，不宣称 Android 14 已测试。编译器与基座版本不同仍可能不兼容；原生启动、业务及录屏待复测。

## 模拟器安装通过，修复测试发现
Runner 46223335278：Android 11 x86 启动成功，adb install 返回 Success，pm path 确认 io.dcloud.HBuilder 已安装；Rust 服务 healthz 返回 ok，adb reverse 8788 成功。Jest 27 默认未发现 .test.cjs，未实际执行任何 UI 业务测试。将测试文件复制为 .test.js，配置同步更新，执行前强制检查 listTests，不允许空测试通过。对已验证的官方基座增加 GitHub Actions cache（仍每次验证签名，缓存失败不阻塞），减少后续重复下载大型发行包。业务测试和录屏仍待确认。

## Android 原生资源同步权限
Runner 46225026308：APK 安装、后端启动、Jest 发现测试、uni-automator 初始化和 5.37 开发资源编译均成功。adbkit 向设备同步资源时 secure_mkdirs Permission denied，导致 runtime 无法连接，业务测试 0 项。下一轮仅在隔离测试分支使用 Android 10 API29 x86（标准基座 targetSdk 28，适用旧式共享存储），安装时授予测试运行时权限，预检基座应用资源目录能否写入，并保存失败截图。此方案是待验证的权限兼容性修复，不修改生产 APP 安全策略，不宣称 Android 11 或更新系统已通过。缓存已保存成功。

## 实际 Android 页面出现，定位版本不一致
Runner 46229580878：Android 10 存储目录预检成功，旧 secure_mkdirs 错误消失。自动化仍未连接 runtime，0 项业务测试执行。已下载真实失败截图 native-failure.png，显示 GlobalChat 聊天首页以及 HTML5+ Runtime 版本冲突弹窗（编译器 5.37、移动 SDK 5.38）。首页含示例会话，不是已登录真实后端的证明。下一轮在 Runner 内从 npm 官方包元数据筛选 5.38 系列，确认 uni-app/uni-app-plus/uni-h5/vite-plugin-uni/uni-automator 同版本发布，再统一安装并记录准确版本。仅修改独立测试流水线，不升级生产依赖或跳过错误弹窗。注册登录、真实消息和录屏仍待复测。

## 原生测试注册页仍为演示模式
Runner 46231919365 已统一到 5.38（npm 3.0.0-alpha-5030820261124002），标准基座安装、开发资源编译、automator 连接均成功，首次执行 1 项业务测试。失败截图显示注册页有“演示模式”提示及三个字段，而真实注册页应为两个字段。说明 socialConfigured 未启用，可能是原生 JS URL 实现或构建环境注入差异，具体原因尚未证实。增加仅在生成的 .app 测试树中应用的固定 loopback origin 配置，严格检查测试环境变量，不更改原始客户端或正式构建；测试继续要求实际后端注册成功，增加阶段日志和超时诊断。已有失败录屏，不代表验收成功。

## 真实账号页面已显示
Runner 46242399289：固定 loopback 配置生效，实际截图显示 GlobalChat ID、设置密码、注册并登录（真实模式，非演示模式），但 generic $$('input') 数量断言超时，尚未提交注册。给生成的测试页面实际控件添加稳定 ID，导航后重新获取当前页面对象，并记录不含凭证的选择器诊断；改用明确 ID 输入、提交和发送，接收端根据真实 server_msg_id 校验渲染文本，保留后端历史核验。仅测试树增加 ID，不修改产品提交逻辑。待 CI 验证。

## 注册提交后运行时未进入首页
Runner 46247847031：真实注册页两个输入框均找到，提交按钮调用成功，但等待 chat-home 超时，退出后前台为 Android Launcher。尚无证据确认账号已创建或具体崩溃原因。源码排查发现注册、密码校验及消息校验依赖浏览器 TextEncoder；原生运行时可能缺失。此测试分支新增纯 ECMAScript UTF-8 字节长度函数，保留所有字节限制，CI 比对 Node Buffer 对 ASCII/中文/emoji/不成对 surrogate 的结果；替换账号页及 shared social-client 的相关调用。增加提交失败前的截图、静态表单错误和独立 Rust 登录 HTTP 状态诊断，不记录凭证。不改变生产后端或正式分支，尚待复测。

## 注册输入未生效，改用系统键盘
Runner 46254303983：UTF-8 函数对照测试通过；真实注册页及控件定位通过，提交后明确显示“请填写账号和密码”，说明自动化 input 调用没有可靠填写实际表单。独立 HTTP probe 也未能执行（Jest 自定义环境可能无 fetch）。改为 adb 系统触摸及键盘输入，从运行时页面坐标和模拟器尺寸换算触点，检查实际控件值长度、仅在键盘显示时收起，并对消息输入使用同一路径；不直接赋值页面状态。使用 node:http 做独立 Rust 请求，不打印凭证。坐标换算与原生键盘效果仍需 Runner 验证；正式产品页面与后端不变。

## 触摸坐标与真实表单值诊断
Runner 46255641714：APK、Rust、页面定位均通过，ADB 输入账号后控件 value() 长度为 0。实际截图（artifact 15307218941）320x640，账号框约 y170–218，原触点 y218 位于下边缘。优先使用未额外叠加状态栏的控件中心，若未弹出键盘再尝试状态栏偏移，要求 IME 打开才输入。生成 QA 页面增加只读、零布局的 Vue 表单长度标记，核验真实模型长度而非组件 value()；不直接修改表单数据，不绕过 UI 注册。此修复仍待 CI 验证，生产构建不受影响。

## Android 核心验收通过与 UI 一致性补测
Runner 46266653254 / commit 6aaa91c：真实注册、登录、双账号私聊、接收方 UI 消息显示和独立 Rust 历史校验均通过，artifact 15311918330 为实际 Android 录屏。与先前 H5 注册录屏逐帧对比，Android 缺少地球 banner，原先直接进入注册页也跳过了启动/欢迎页。两端共用 design-v3/account-access.vue；保留 H5 动态 WebP，APP-PLUS 改用同仓库 H5 reduced-motion 静态地球素材及明确尺寸，规避旧 WebView 的动画或 CSS 尺寸兼容风险（具体渲染原因未完全确认）。Android 未登录从聊天入口转向启动/欢迎页；测试走欢迎页的实际按钮，校验图片 load 事件、尺寸并保存启动/欢迎/注册/登录截图。新增真实群组列表与双向群聊测试，建群和入群审批由隔离 API 准备，不宣称原生建群/审批 UI 已覆盖。原生群聊与视觉修复待新 CI 实测；人工对照截图仍需验收。

## 新增启动流程回归失败，隔离视觉与入口改动
Runner 46270682574：资源编译、APK 安装、后端启动通过；测试开始后 automator WebSocket Connection closed，前台为 Android FallbackHome，未取得任何地球加载通过记录或群聊结果。确切断开原因未知。先撤回新增 chat-home 首次启动自动跳转，恢复已验证的启动入口以隔离变量；保留 APP-PLUS 静态地球与尺寸修复，测试通过明确路由打开启动页预览及欢迎页，并通过真实按钮进入注册/登录。增加阶段日志、检查前截图和 Android crash/进程诊断。首次启动自动进入欢迎页暂不视为完成，待视觉和业务回归通过后单独验证；不影响 H5。群聊验收仍待执行。

## 地球加载与真实注册登录复测成功
Runner 46272153500：启动/欢迎/注册/登录四张实际截图与图片 load 验证均通过；真实注册、独立 Rust 登录核验、A 发给 B、B 实际显示消息均通过。B 回复时模型长度已正确，但自动化找不到发送按钮，失败截图确认输入内容和右侧绿色按钮可见，图标空白。修复 APP-PLUS 附件/发送 SVG 的可见字符替代（H5 保持 SVG），输入后校验真实草稿仍存在，以实际按钮或 composer 内唯一主按钮的边界执行 Android 系统触摸，再独立验证接收方服务器历史。新增群组动态 ID 选择器，修复原群列表遍历问题。仍待 CI 完整私聊回归及群聊验收；App 首次启动自动跳转仍未验证。
