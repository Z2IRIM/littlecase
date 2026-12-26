# LittleCase

LittleCase 是一个自托管的私人收件箱。你可以在电脑上放入文件，关机后用手机取走，也可以从手机发回一段文字，在电脑上一键复制。

主线源码为服务端和桌面端 0.10.0、iPhone 0.9.0，包含[缩略图和并行传输](./docs/planning/streaming-thumbnails.md)。在源码目录手动运行服务前，请执行 `npm ci --prefix server --ignore-scripts --include=optional` 安装锁定的图片处理依赖。

**已发布版本为服务端 0.9.0，[Windows 0.9.0](./docs/planning/box-clients.md)，[iPhone 0.8.0](./docs/planning/box-clients.md)。** 在 Box 按设备收发消息、图片和文件。在历史中按来源查找内容，在设置中管理配对、外观与 [iPhone 更新](./docs/frontend/ios.md#检查更新)。配对设备可下载管理员发布的待签 IPA。详见[客户端更新](./docs/planning/client-updates.md)和[原件到期与维护](./docs/planning/expiry-09.md)。

在[桌面应用](./docs/frontend/desktop.md)选择「部署到我的 VPS」，按提示核对 SSH 身份、域名和文件规则。Windows 0.9.0 发行包内置服务端 0.9.0。已有服务可用配对信息连接，管理电脑可通过 SSH 找回权限。默认只提供 API，浏览器直接打开域名返回 404。详见[部署手册](./docs/service/operations.md)和[桌面验证与回退](./docs/planning/unified-release.md)。

## 使用方式

- 在管理电脑打开「设置 → [服务管理](./docs/service/console.md)」查看授权、更新服务、查看存储和调整文件规则。管理页与已连接设备都能生成五分钟一次性码及二维码。[iPhone 应用](./docs/frontend/ios.md)可扫码添加。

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
