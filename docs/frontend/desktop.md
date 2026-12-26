# 桌面应用

Windows 0.7.0 内置服务端 0.9.0，已[移除收件箱备份和恢复](../planning/expiry-09.md)。客户端包含[部署与恢复向导](../../web/src/Start.tsx)、[托盘收件箱](../../web/src/windows/WindowsRoom.tsx)和[服务管理](../service/console.md)。桌面端使用 Electron 45.8.2，本机运行已打包的页面，不加载服务器提供的脚本。Windows 更新清单有独立发行签名，EXE 尚无 Authenticode 签名，macOS 仅在安装时本机临时签名。平台覆盖见[速率与缓存验证](../planning/transfer-cache.md)、[Windows 面板验证](../planning/windows-room-04.md)和[统一入口验证](../planning/unified-release.md)。

## 安装与使用

- 新实例选择「部署到我的 VPS」，按[服务手册](../service/operations.md)准备域名与 SSH 授权。检查通过后确认文件规则，部署成功后自动为本机配对。
- 普通设备选择「连接已有收件箱」。可粘贴完整配对信息，核对目标后确认，或手动填写地址与一次性码。检查连接仅探测匿名接口。
- 更换管理电脑时选择「找回服务管理权限」，验证 SSH 后连接已有服务。旧版已配对且本机存在原管理配置时，选择「验证并继续」即可迁移。新版独立保存主机公钥绑定并沿用原 SSH 密钥路径，不复制私钥。已授权电脑可从设置进入管理页，原桌面管理快捷方式通过 `--manage` 打开同一窗口。

先核对下载来源、版本和 SHA-256，再解压到新目录。系统拒绝运行时使用受信任的开发环境或经过正式签名的发行包，不关闭平台安全检查。

| 平台 | 安装与启动 |
| --- | --- |
| Windows x64 | 在解压后的目录运行 `./Install-LittleCase.ps1`，安装到当前用户的 Programs 目录，生成开始菜单快捷方式。独立验证可用 `-Isolated` 安装到解压目录下的 TestInstall，仍需为测试单独指定凭据目录与应用数据目录 |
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

- 已配对设备进入「设置 → 关于 LittleCase」。启动、回到托盘面板或重连时自动检查，成功检查后的 24 小时内跳过。可关闭自动检查，也可点刷新图标随时查询。出现新版时设置图标显示圆点。
- 按向下箭头下载，方形按钮取消。收起面板可继续下载，退出应用将丢弃临时包。清单签名和整包摘要通过后，确认「安装并重启」才会切换。先处理草稿、待发附件和进行中的传输。
- 安装在当前用户的 Programs 下，保留原版本，更新开始菜单和已有的统一服务管理快捷方式。从 ZIP 直接运行也会安装到该目录，原解压目录不会被覆盖。出现问题可完全退出后运行旧目录的 LittleCase.exe。
- 客户端升级与管理页的服务升级独立。发布和校验流程见[运行手册](../service/operations.md#发布客户端稳定版)。

## Windows 托盘与剪贴板

- 配对后点击通知区域的 LittleCase 图标呼出或收起面板。固定后失焦仍置顶。关闭按钮、Alt+F4 只收起面板，右键托盘图标选择「退出 LittleCase」结束应用。收起保留编辑、阅读与传输状态，设备被撤销时卸载私有界面。
- [窗口控制](../../desktop/panel.mjs)按[托盘位置](https://www.electronjs.org/docs/latest/api/tray)和[显示器可用区域](https://www.electronjs.org/docs/latest/api/screen)计算逻辑坐标。常规尺寸为 472 × 708，靠近任务栏、留出 10 个逻辑像素，空间不足时收缩。系统文件对话框临时阻止失焦收起。首次连接和 SSH 管理使用普通窗口尺寸，管理视图保留独立权限边界。
- [复制与保存](../../web/src/windows/RoomActions.tsx)按条目 ID 读取全文。图片从授权预览读取，以原始像素解码，复制静态 PNG。动图、文件格式及元数据需下载原件保留。主进程只接受受信任主框架提交的 PNG 数据，限制为 64 × 1024² 像素和 256 MiB。成功提示等待 [Electron 剪贴板](https://www.electronjs.org/docs/latest/api/clipboard)写入完成。
- 页面本地存储只保存头像、色彩、字号和头像显示偏好。主进程独立管理[加密缓存和传输计数](../planning/transfer-cache.md)，不会把配对密钥、磁盘位置交给网页。提醒沿用桌面设置。文件规则和设备操作继续使用现有服务接口。

## 构建和边界

1. 按[服务手册](../service/operations.md)构建 Web，再用 `npm run build:console` 构建本地管理页。单独运行 `npm ci --prefix desktop --ignore-scripts` 安装桌面锁文件中的依赖。Windows 封装机需要 .NET Framework 的 C# 编译器构建 SSH 密码对话框。
2. 从 [Electron 发布页](https://github.com/electron/electron/releases)获取与 [desktop/package.json](../../desktop/package.json) 相同版本、平台及架构的原始 ZIP，保留文件名，放在单独缓存目录。使用 Python 3.11 或以上执行 `python desktop/package.py <平台> <缓存目录>`，平台为 win32-x64、darwin-arm64 或 darwin-x64。
3. [打包脚本](../../desktop/package.py)检查 Electron 自带清单的 SHA-256，组装本地页面、原生入口、许可证、凭据助手和安装脚本，检查压缩包可读性。输出在 release 目录，禁止覆盖同名产物。
4. [主进程](../../desktop/main.mjs)验证窗口、主框架和页面来源。[预加载接口](../../desktop/preload.cjs)只开放具体动作。[本地协议](../../desktop/transport.mjs)限定静态资源、接口和转发请求头，使用系统及 Node 信任根，拒绝重定向。凭据仅由本机受信任代码使用。设计参考 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)。
