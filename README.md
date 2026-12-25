# LittleCase

LittleCase 是一个自托管的私人收件箱。你可以在电脑上放入文件，关机后用手机取走，也可以从手机发回一段文字，在电脑上一键复制。

**服务端 0.3.0 开发版。** 按[部署手册](./docs/service/operations.md)准备私有 HTTPS 服务、可信证书、独立存储、保留时长和大小上限。在 [Windows 或 macOS 桌面端](./docs/frontend/desktop.md)或 [iOS 应用](./docs/frontend/ios.md)中填写服务地址。默认部署只提供 API，浏览器直接打开域名返回 404。另提供 [Codex 插件与 MCP 工具](./docs/service/agents.md)。平台覆盖见[初版验证记录](./docs/planning/verification.md)和[服务端与 Windows 修复记录](./docs/planning/api-desktop-release.md)。

## 使用方式

- 通过 [私有管理页](./docs/service/console.md)管理授权、服务、存储、文件规则和备份。管理页与已连接设备都能生成五分钟一次性码及二维码。iPhone 扫码需要带「扫码添加」的新客户端。

- 在 Windows、macOS 和 iOS 上访问同一个收件箱，预览、下载文件，到期自动清理。
- 手动发送文字，在另一台设备上按需复制，保留本机剪贴板内容。
- 按关键词、来源和内容类型查找条目。Agents 分类集中展示消息、表单、问答和报告。
- [设备首次配对](./docs/product/LittleCase-需求与交互方案.md#设备连接与安全边界)后，同机的项目、Agent 和新旧会话复用连接。只需管理设备，可远程撤销。
- 通过 MCP 接收 Agent 发来的信息、图表与附件。工具可按需投递、发起交互和取回对应结果，默认无权浏览整个私人收件箱。

## 项目文档

- [需求与交互方案](./docs/product/LittleCase-需求与交互方案.md)列出产品规则、已确认交互、待决事项和验收场景。
- [前端设计与交互规范](./docs/frontend/inbox-preview.md)包含桌面与手机对照图、布局参数和操作路径。
- [开发计划](./docs/planning/development-plan.md)说明各阶段的依赖、交付范围、工作量估算与验收条件。
- [私人收件箱开发需求原稿](./docs/product/私人收件箱开发需求文档.md)保留早期设想和原始验收编号。

参与开发前，请查阅[开发索引](./docs/dev_index/dev_index_agent.md)。

## 许可证

LittleCase 采用 [GNU 通用公共许可证第 3 版](./LICENSE)（`GPL-3.0-only`），仅限第 3 版。
