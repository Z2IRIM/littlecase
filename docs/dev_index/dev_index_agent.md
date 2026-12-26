# Little Case 开发索引

G1–G4 已有初版实现。各平台验证范围、证据与未完成事项以验证记录为准。G0、G5 为可选的原生会话桥接，未启用。

- [iPhone 0.8.0 与 Windows 0.9.0 的 Box、头像、标题与固定读数验证](../planning/box-clients.md)
- [Windows 0.8.3 设置页检查更新、传输显示与缓存验证、原生窗口圆角、WebView2 宿主及回退](../planning/windows-webview2.md)
- [服务端 0.9.0 与 Windows 0.7.0 移除数据备份、原件到期清理及兼容边界](../planning/expiry-09.md)
- [私有服务运行、配对、存储和维护](../service/operations.md)
- 每次交付 iPhone 或 Windows 稳定版，默认[发布到私有更新源并回读验收](../service/operations.md#发布客户端稳定版)。另见 [Windows 首次安装与更新](../frontend/desktop.md#windows-客户端更新)、[双端发布验证和回退](../planning/client-updates.md)。
- [两端常驻速率表、单位进位与缓存规则](../frontend/inbox-preview.md#传输速率与本地缓存)、[跨启动缓存及两端验证](../planning/transfer-cache.md)、[iPhone 冷启动缩略图](../planning/transfer-cache.md#iphone-冷启动缩略图)
- [服务端 0.7.0 可选通知发布](../service/operations.md#外部通知发布)、[接入验证与回退](../planning/pushhub-07.md)
- [iPhone 0.7.1 短传输、并发复用与更新入口](../planning/transfer-cache.md#iphone-071)、[iPhone 检查更新与 SideKite 交接](../frontend/ios.md#检查更新)、[私有更新源发布](../service/operations.md#发布-iphone-更新)和 [0.6.0 验证与回退](../planning/ios-update-06.md)
- [iPhone 0.5.0 头像、相册多选直发、照片堆与全屏交互](../frontend/inbox-preview.md#iphone-交互定稿)
- [iPhone 0.5.0 分组与缓存边界、验证范围和回退](../planning/ios-room-05.md)
- [iPhone 0.4.0 构建、阅读器验证与回退](../planning/ios-viewer-release.md)
- [iPhone 0.3.0 的 room、历史、文件预览与服务端 0.5.0 验证](../planning/ios-room-release.md)
- [Windows 托盘与 Box 交互](../frontend/inbox-preview.md#windows-托盘面板)、[面板快捷键](../frontend/desktop.md#面板快捷键)、[窗口行为与复制边界](../frontend/desktop.md#windows-托盘与剪贴板)、[0.4.0 验证及回退](../planning/windows-room-04.md)
- [Windows 0.3.1 统一入口、服务端 0.4.0 部署与回退验证](../planning/unified-release.md)
- [服务端 0.3.0 默认关闭 Web 入口、Windows 0.2.1 配对诊断与回滚](../planning/api-desktop-release.md)
- [VPS 私有管理、设备授权、存储与审计](../service/console.md)，含[0.2.0 部署验证和回滚](../planning/console-release.md)
- [MCP、Codex 插件和交互回执](../service/agents.md)
- [Windows 与 macOS 安装、构建和系统接口](../frontend/desktop.md)
- [iOS 应用、分享扩展、小组件和推送](../frontend/ios.md)，含[真机 IPA 打包与 SideKite 签名](../frontend/ios.md#用-sidekite-签名真机包)
- [初版验证记录与覆盖范围](../planning/verification.md)，含[四端收发矩阵及模拟器与真机的区别](../planning/verification.md#四端互通)

- [开发计划、Gate 依赖与验收追踪](../planning/development-plan.md)
- [产品规则、已确认交互、接入边界与验收](../product/LittleCase-需求与交互方案.md)
- [前端设计与交互规范、桌面与手机对照图](../frontend/inbox-preview.md)
- [私人收件箱开发需求原稿](../product/私人收件箱开发需求文档.md)
- [设备首次配对、同机会话复用与远程撤销](../product/LittleCase-需求与交互方案.md#设备连接与安全边界)
- [服务端鉴权、凭据管理与交互结果归属](../planning/development-plan.md#设备连接与调用边界)
- [Codex 插件配置与按需调用](../product/LittleCase-需求与交互方案.md#codex-插件与服务配对)
- [前端组件清单](../frontend/widget_list.md)
- [项目许可证（GPL-3.0-only）](../../LICENSE)
