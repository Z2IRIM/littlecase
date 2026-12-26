# 桌面应用

[Windows 0.10.0](../planning/streaming-thumbnails.md) 内置服务端 0.10.0，已[移除收件箱备份和恢复](../planning/expiry-09.md)。客户端包含[部署与恢复向导](../../web/src/Start.tsx)、[托盘收件箱](../../web/src/windows/WindowsRoom.tsx)和[服务管理](../service/console.md)。Windows 使用[系统 WebView2 与本机宿主](../planning/windows-webview2.md)，macOS 保留 Electron 45.8.2。两端只运行应用内置页面，不加载服务器提供的脚本。Windows 更新清单有独立发行签名，EXE 尚无 Authenticode 签名，macOS 仅在安装时本机临时签名。平台覆盖见[速率与缓存验证](../planning/transfer-cache.md)、[Windows 面板验证](../planning/windows-room-04.md)和[统一入口验证](../planning/unified-release.md)。

## 安装与使用

- 新实例选择「部署到我的 VPS」，按[服务手册](../service/operations.md)准备域名与 SSH 授权。检查通过后确认文件规则，部署成功后自动为本机配对。
- 普通设备选择「连接已有收件箱」。可粘贴完整配对信息，核对目标后确认，或手动填写地址与一次性码。检查连接仅探测匿名接口。
- 更换管理电脑时选择「找回服务管理权限」，验证 SSH 后连接已有服务。旧版已配对且本机存在原管理配置时，选择「验证并继续」即可迁移。新版独立保存主机公钥绑定并沿用原 SSH 密钥路径，不复制私钥。已授权电脑可从设置进入管理页，原桌面管理快捷方式通过 `--manage` 打开同一窗口。

先核对下载来源、版本和 SHA-256，再解压到新目录。系统拒绝运行时使用受信任的开发环境或经过正式签名的发行包，不关闭平台安全检查。

| 平台 | 安装与启动 |
| --- | --- |
| Windows x64 | 需要 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。在解压后的目录运行 `./Install-LittleCase.ps1`，安装到当前用户的 Programs 目录，生成开始菜单快捷方式。独立验证可用 `-Isolated` 安装到解压目录下的 TestInstall，仍需为测试单独指定凭据目录与应用数据目录 |
| Apple 芯片 Mac | 下载 darwin-arm64 版，使用系统归档实用工具解压，保留框架符号链接。安装机需要 Xcode 命令行工具。在终端执行 `bash Install-LittleCase.command`，安装器编译钥匙串助手，签名并验证后放入当前用户的 Applications 目录 |
| Intel Mac | 选择 darwin-x64 版，安装步骤相同。此架构仅做归档校验，未在 Intel 实机运行 |

每台设备需要新码，二维码与文字码只能合计使用一次。域名首页默认返回 404，可在客户端中验证连接。同一系统用户可与[插件](../service/agents.md)共享设备连接。Windows 使用 DPAPI，macOS 使用系统钥匙串。升级或 macOS 钥匙串访问控制变化时可能出现系统提示。

0.2.1 区分地址、解析、证书、超时、配对码、服务拒绝和凭据存储错误。连接超时或本机保存失败时先查设备授权，确认服务端有无完成配对。不要反复提交旧码。保留系统和 Node 的证书校验，遇到合成地址时按原域名验证 HTTPS 请求。

- 拖入文件、粘贴截图或选择文件发送。选择下载位置后，完整接收原件才写入目标文件。取消不改动已有文件。
- 文字编辑后手动发送，收到的文字只有按下复制按钮才会写入剪贴板。
- 可在设置中开启所有新条目提醒。应用运行并连接时根据事件流提醒，通知中只显示有新内容。点击按条目标识重新读取。应用退出、系统拦截或长时间离线时请重新打开收件箱核对。
- 升级前退出应用并保留旧版本。Windows 按版本分目录安装。Mac 将旧应用移到用户选定的备份目录，再安装新包。出现问题可换回原应用。卸载本机程序与撤销连接独立，设备丢失时在其他设备或服务管理端撤销。

## Windows 客户端更新

0.5.0 及更早版本需按上面的方法手动安装一次 0.6.0 或更新版。退出旧托盘进程，从开始菜单启动新版本，保留原有配对和管理资料。

- 0.8.3 起，已配对设备在「设置」的「应用」分组直接点「检查更新」，打开「关于 LittleCase」面板并立即查询。正在检查、下载、等待安装或安装时只显示当前任务。0.6.0 至 0.8.2 的入口是「关于 LittleCase」，点进去再按刷新图标检查。
- 启动、回到托盘面板或重连时默认自动检查，成功检查后的 24 小时内跳过。关闭自动检查后仍可手动查询。出现新版时设置图标显示圆点。
- 按向下箭头下载，方形按钮取消。收起面板可继续下载，退出应用将丢弃临时包。清单签名和整包摘要通过后，确认「安装并重启」才会切换。先处理草稿、待发附件和进行中的传输。
- 安装在当前用户的 Programs 下，保留原版本，更新开始菜单和已有的统一服务管理快捷方式。从 ZIP 直接运行也会安装到该目录，原解压目录不会被覆盖。出现问题可完全退出后运行旧目录的 LittleCase.exe。
- 客户端升级与管理页的服务升级独立。发布和校验流程见[运行手册](../service/operations.md#发布客户端稳定版)。

## Windows 托盘与剪贴板

Windows 11 的外窗圆角由[窗口控制](../../desktop/webview/Panel.cs)在每次创建窗口句柄时请求。托盘与管理模式切换可能重建句柄。保留系统在最大化和贴靠时的边缘行为。验收需检查桌面最终显示的四个角，WebView2 内页截图只能核对页面布局。详见[0.8.1 窗口对照](../planning/windows-webview2.md#081-外窗圆角)。

- 配对后点击通知区域的 LittleCase 图标呼出或收起面板。固定后失焦仍置顶。关闭按钮、Alt+F4 只收起面板，右键托盘图标选择「退出 LittleCase」结束应用。收起保留编辑、阅读与传输状态，设备被撤销时卸载私有界面。
- [窗口控制](../../desktop/webview/Panel.cs)根据点击位置、显示器工作区和 WebView2 的实际像素比计算边界，计入系统文字缩放。常规尺寸为 472 × 708，靠近任务栏、留出 10 个逻辑像素，空间不足时收缩。系统文件对话框临时阻止失焦收起。首次连接和 SSH 管理使用普通窗口尺寸，管理视图保留独立权限边界。
- [Box 和历史](../../web/src/windows/Feed.tsx)及阅读器内的图片附件优先加载[独立缩略图](../planning/streaming-thumbnails.md)。小图队列同时处理两路，不占用原件进度环。点开时复用可见列表中已加载的小图，原图收完即替换。原图预览和保存走独立文件流，上传仍允许三路。
- [复制与保存](../../web/src/windows/RoomActions.tsx)按条目 ID 读取全文。图片从授权预览读取，以原始像素解码，复制静态 PNG。动图、文件格式及元数据需下载原件保留。[收件箱桥接](../../desktop/webview/bridge.js)只接受 PNG，限制为 64 × 1024² 像素和 256 MiB。图片等到 WebView2 的剪贴板写入完成再提示成功。文字、密钥选择、文件保存及托盘通知由[本机宿主](../../desktop/webview/Native.cs)处理。
- [Box、历史和设置](./inbox-preview.md#传输速率与本地缓存)固定显示上传和下载速率。18 款本机头像与 iPhone 共用同一套资源，选择仅保存在本机。
- 头像、主题、色彩、字号和头像显示偏好由宿主校验。未保存新偏好时，只读取旧存储中可以确认的外观值。遇到不支持的格式，沿用原始默认外观。后台进程独立管理[加密缓存和传输计数](../planning/transfer-cache.md)，不会把配对密钥、磁盘位置交给网页。提醒沿用桌面设置。文件规则和设备操作继续使用现有服务接口。

### 面板快捷键

Windows WebView2 客户端从 0.10.0 起支持面板快捷键。「设置 → 偏好 → 面板快捷键」默认关闭，选择保存在本机。开启后，LittleCase 在托盘运行时按 Ctrl + Space 打开面板，再按一次收起，即使已固定也一样。收起保留当前页面、草稿和传输，完全退出后快捷键失效。

[Windows 宿主](../../desktop/webview/PanelHotkey.cs)用 [RegisterHotKey](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-registerhotkey) 注册固定组合并禁止长按重复触发。面板隐藏时保留注册，切入配对向导、服务管理或退出时释放，回到已配对面板或窗口句柄重建后按保存的偏好重新注册。文件选择期间忽略切换。

首次启用时若系统拒绝注册，开关保持关闭。若已保存的快捷键在重启或返回面板时被占用，设置行会提示暂未生效，保留原偏好。释放冲突后可关闭并重新开启。不会替用户更改输入法或其他应用的设置。

## 构建和边界

1. 按[服务手册](../service/operations.md)构建 Web，再运行 `npm run build:console`。两个平台打包都使用原有的 Web 和管理页面。
2. Windows 使用 .NET 10 SDK、系统 .NET Framework C# 编译器、[锁定依赖](../../desktop/webview/packages.lock.json)及 [Node.js 24.24.0 Windows x64 原始 ZIP](https://nodejs.org/dist/v24.24.0/)。保留 ZIP 文件名并放到构建缓存目录。在仓库根目录执行下列命令，`$Cache` 指向独立目录。运行时随包分发，WebView2 浏览器引擎由系统提供。

   ```powershell
   dotnet restore desktop/webview/LittleCase.csproj --locked-mode
   dotnet publish desktop/webview/LittleCase.csproj -c Release --no-restore -o "$Cache/native"
   py -3 -B desktop/package.py win32-x64 $Cache
   ```
3. macOS 使用 `npm ci --prefix desktop --ignore-scripts` 安装独立的打包依赖。从 [Electron 发布页](https://github.com/electron/electron/releases)获取与 [desktop/package.json](../../desktop/package.json) 相同版本、平台及架构的 ZIP。使用 Python 3.11 或以上执行 `python desktop/package.py <平台> <缓存目录>`，平台为 darwin-arm64 或 darwin-x64。
4. [打包脚本](../../desktop/package.py)检查对应运行时的 SHA-256 和 Windows 宿主版本，组装本地页面、原生入口、许可证、凭据助手和安装脚本。输出在 release 目录，禁止覆盖同名产物。
5. Windows 的[文档控制器](../../desktop/webview/DocumentView.cs)限定两个来源的页面与操作。[本机传输](../../desktop/webview/stream.mjs)仅绑定回环地址并核对进程内随机请求头，不提供管理接口。macOS 使用[主进程](../../desktop/main.mjs)和[预加载接口](../../desktop/preload.cjs)。两端复用[请求白名单与 TLS 验证](../../desktop/transport.mjs)，拒绝上游重定向，网页无法读取设备凭据。
