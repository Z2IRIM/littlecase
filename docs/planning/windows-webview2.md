# Windows 0.8 系列迁移到 WebView2

Windows 客户端改用系统 WebView2，沿用 0.7.0 的 React 收件箱和服务管理页面。宿主及安装运行环境发生变化，按正式版前的功能增强升至 0.8.0。服务端保留 0.9.0，iPhone 和 macOS 本次未发布。安装和构建见[桌面应用](../frontend/desktop.md)。

## 0.8.2 传输显示与缓存

[补丁说明](../releases/windows-0.8.2.txt)。保持[空闲波形和活动方向读数](../frontend/inbox-preview.md#传输速率与本地缓存)。分隔线原本占用了按钮内的非对称留白，独立的进度环又受普通图标尺寸影响。分隔线现位于相邻按钮之间，进度环按按钮边界缩放。宿主合并传输状态通知，前台按需读快照，减少短传输的显示延迟。

- 使用隔离的 WebView2 测试实例、本地样图和模拟上游。471 像素宽的 room 波形由偏左 4 个逻辑像素修正到居中。核对[悬停](../frontend/reference/windows-webview2/rate-idle.png)、[双向读数和下载进度环](../frontend/reference/windows-webview2/rate-both.png)、单向收发、短上传、切换三页、320 像素窄窗及曲线。
- 同一张 106,903 字节图片在缩略图未完成时再次打开，原先下载两份，现只完整下载一份。后续打开大图、另存、重启复用时各自核验 1 字节。核对另存内容、410 失效、取消与损坏处理。沿用[缓存限制和隔离规则](./transfer-cache.md#边界)。
- 安装包为 84,243,939 字节，SHA-256 为 `692ad7ccada80a8e668a470fae5fff6466c50b1311c065a0f462ab5392075bb2`。0.8.1 更新器首次隔离安装报错，未确定原因。其后连续三次验签、下载、复核和安装通过，均逐个对照 51 个文件。本机两个快捷方式指向 0.8.2，保留原版目录。回退时退出托盘并恢复 0.8.1 入口即可，无数据迁移。

## 0.8.1 外窗圆角

0.8.0 只比对了 WebView2 内的页面，遗漏了最外层窗口。无边框 WinForms 窗口在本机没有自动圆角。0.8.1 在[窗口句柄创建时](../../desktop/webview/Panel.cs)请求 Windows 11 的 [DWM 系统圆角](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-rounded-corners)。切换托盘和普通窗口会改变 ShowInTaskbar，必须对重建的句柄重新设置。最大化和贴靠仍由系统控制。旧系统保留原窗口行为。

- 同一台电脑、相同缩放和模拟消息下，在纯色底板上截取桌面合成后的窗口，保留四边各 6 个物理像素作参照。[0.8.0 直角](../frontend/reference/windows-webview2/corners-before-room.png)与 [0.8.1 圆角](../frontend/reference/windows-webview2/corners-after-room.png)的外窗都是 741 × 1115 物理像素，页面均为 471 × 708 逻辑像素。页面内部截图不能代替这项检查。
- 对照首次打开、置顶后收起重开、进入服务管理、改变尺寸、最大化还原、返回 room 六种状态，逐行检查四个角处露出的底色。修复前四角均无底色，修复后 24 处轮廓相同。两个界面的 6 个静态资源逐字节不变。
- 旧版更新器在隔离试装中曾返回安装错误。直接解包通过，随后原装 0.8.0 更新器连续三次完成验签、下载和安装。第一份成功结果的 51 个文件与发行包完全相符。未确定首次失败的原因，不更改旧安装器。失败时旧版仍可使用，必要时通过[手动安装](../frontend/desktop.md#安装与使用)切换。
- [0.8.1 补丁](../releases/windows-0.8.1.txt)仅更新 Windows，安装包为 84,243,163 字节，SHA-256 为 `8b4e6f89026cd7c58f2165bbd032309ea44f4d4bdf3ebf7baba0f17382046bfb`。本机两个入口均指向 0.8.1，已在正式管理窗口读回圆角设置和服务正常状态。私有更新源验签及整包回读通过，匿名访问清单和安装包均为 401。

## 运行边界

- [Windows 入口](../../desktop/webview/Program.cs)负责单实例、托盘和窗口生命周期。[窗口控制](../../desktop/webview/Panel.cs)按显示器工作区和浏览器的实际像素比处理系统文字缩放。收起面板、进入管理和返回保留同一个收件箱文档。
- [文档控制器](../../desktop/webview/DocumentView.cs)只加载包内页面。管理页和收件箱各用独立来源与操作白名单，禁用外部导航、弹窗和宿主对象。[桥接](../../desktop/webview/bridge.js)保留原页面调用方式。管理操作经私有进程管道进入原有 SSH 通道。配对、凭据、缓存和自动更新逻辑继续使用原有模块。
- [本机传输](../../desktop/webview/stream.mjs)只处理回环上的收件箱接口。每次启动重新分配端口和随机请求头，校验 Host、Origin 及路径。临时请求头由宿主附加，不进入 URL、页面脚本或上游请求。授权信息只在后台进程用于已配对的 HTTPS 来源。拒绝上游重定向。
- 原生文件选择器只向后台返回路径。收到完整文件且字节数相符后才替换目标。外观只接受头像、显示头像、主题、配色和字号。首次读取兼容原收件箱来源的完整未压缩偏好记录，跳过已压缩、截断或无法识别的数据。旧存储不做写入。后续修改持久化到当前用户的应用目录。
- [Windows 封装](../../desktop/package.py)包含自包含的 .NET 10.0.16 宿主、锁定的 [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3719.77) 和 [Node.js 24.24.0](https://nodejs.org/dist/v24.24.0/) 运行时。封装时核对宿主版本与 Node 原始包摘要。Windows 包没有 Electron 运行时，保留旧更新器要求的入口文件。浏览器引擎使用系统安装的 [WebView2 运行时](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)。宿主设计参考 [WebView2 安全指南](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security)。

## 界面对照

同一台 Windows 电脑使用 150% 显示缩放、105% 文字大小、深色主题。两次测试均使用隔离目录和相同的虚构消息。分别在旧版 Electron 和新版 WebView2 的渲染器中切页，等待动画结束、移除测试焦点后采集页面。两版视口均为 471 × 708 个逻辑像素，内容截图均为 742 × 1116 像素。下表核对可见按钮、输入框、标题、气泡及部分容器的矩形位置和尺寸。

| 页面 | 0.7.0 | 0.8.0 | 矩形完全相同 | 每像素最大通道差值的均值（0 到 255） |
| --- | --- | --- | ---: | ---: |
| room | [原版](../frontend/reference/windows-webview2/old-room.png) | [新版](../frontend/reference/windows-webview2/new-room.png) | 23 / 23 | 1.30 |
| 历史 | [原版](../frontend/reference/windows-webview2/old-history.png) | [新版](../frontend/reference/windows-webview2/new-history.png) | 21 / 21 | 0.97 |
| 设置 | [原版](../frontend/reference/windows-webview2/old-settings.png) | [新版](../frontend/reference/windows-webview2/new-settings.png) | 18 / 18 | 1.27 |

收件箱与管理页共 6 个 HTML、CSS、JS 文件和 0.7.0 逐字节相同。字体抗锯齿、背景渐变和动态版本文字存在像素差异。截图只覆盖当前环境和选定状态。[管理视图](../frontend/reference/windows-webview2/admin.png)使用模拟状态，未采集真实设备或消息画面。

## 验收与回退

- 隔离运行覆盖文字发送、64 KiB 上传、替代文件选择器后的下载内容核对、事件流中断重连、置顶切换、收起再打开保留草稿、管理页五项导航、桥接隔离及返回。320 × 440 视口没有文档溢出。缺失或错误的临时请求头、外部来源和非白名单请求均拒绝，未配对的会话请求返回 401。
- 原版 0.7.0 更新模块使用本地签名清单和模拟下载响应，拒绝修改后的说明。首次安装未完成，旧程序未给出具体原因。诊断解包通过后，原始安装器在三个全新目录内连续升级成功。第一份成功结果的 51 个文件逐个通过摘要比对，另两份复核主程序摘要。未在其他实体电脑上验证升级重启。
- 当前用户开始菜单和桌面服务管理入口已切换。安装后的 51 个文件与旧更新器的安装结果相符。只读核对原有配对、SSH 管理、服务完整性与 HTTPS，并通过正式管理窗口确认 WebView2 已加载、返回按钮及服务正常状态可见。没有用生产收件箱发送测试消息，也没有写入用户剪贴板、触发真实系统通知或重新部署服务。
- [Windows 更新说明](../releases/windows-0.8.0.txt)对应 `LittleCase-0.8.0-win32-x64.zip`，84,243,830 字节。SHA-256 为 `92774a28d7bbdc5e6efdbd6e6cb0c7ab65c3cc1c0c4df8e11034a284a51aae3d`。发行签名用于更新清单，EXE 未做 Authenticode 签名。已发布到配对设备更新源，匿名清单及下载均返回 401，配对后验签和整包回读摘要通过。
- 手动切换时先处理未发草稿，再从托盘退出旧版。回退时从托盘退出 0.8.0，运行原版本目录下的 LittleCase.exe。管理入口可从旧版本执行 `--manage`。更新源不允许用不同内容覆盖同一版本，需要修正时签发更高版本。
