# LittleCase 插件与 MCP 接入

## 首次使用

1. 先按[服务手册](./operations.md)部署自己的 HTTPS 实例。Windows 使用当前系统账户的 DPAPI，macOS 使用钥匙串。开发版 macOS 需要 Swift 命令行工具或已编译的钥匙串助手。适配器使用受维护的 Node.js 24 或更新兼容版本，无需额外安装 npm 依赖。
2. 已通过桌面应用配对的设备可以直接复用。首次在命令行接入时，从仓库目录运行 `node plugin/connect.mjs`，在交互终端中输入实例根地址、设备名称和短时配对码。再次运行可检查现有连接。切换实例用 `node plugin/connect.mjs --replace`，旧连接在原实例的设备管理中撤销。浏览器站点凭据不复制到本地进程。
3. 在仓库根执行以下命令安装本地插件。在客户端重启后查看 LittleCase 工具是否可用。安装本身不发送任务内容。该操作将当前仓库登记为本地插件来源，需保留源目录。

```sh
codex plugin marketplace add .
codex plugin add littlecase@littlecase-local
```

4. Codex 插件以自身目录启动。默认只从当前用户主目录下的 LittleCase/Outbox 投递文件，首次使用时创建此目录，或给 Codex 进程设置 `LC_EXPORT_ROOT` 指向独立的绝对投递目录。不要使用用户主目录、整个磁盘或存有凭据的目录。提交相对路径，拒绝越界、隐藏文件、链接和常见凭据文件。不把文件路径当成已上传的内容。
5. 试用时可说“把这次交付的报告和截图发到 LittleCase，分开列出已验证和未验证的内容”。打开手机收件箱查看真实附件。再让同一任务发配置表单，在手机上提交，从原任务取回结果。

## 适配器与调用边界

- [插件清单](../../plugin/.codex-plugin/plugin.json)与[本地市场](../../.agents/plugins/marketplace.json)提供 Codex 发现入口。[标准输入输出服务](../../plugin/mcp.mjs)按行处理 JSON-RPC，支持 2025-11-25 等协议版本。[公开参数](../../plugin/schema.mjs)与[调用实现](../../plugin/bridge.mjs)定义投递和回执。
- 通用 MCP 主机将命令设为 node，参数设为仓库中 `plugin/mcp.mjs` 的绝对路径。默认支持单向投递，相对路径以主机的工作目录或指定的投递目录为准。只有明确保证每个任务独占一个进程的主机才能加 `--one-task-per-process` 开启交互。该模式重启后不能取回旧任务的回复。
- Codex 使用 `--codex`，适配器从客户端注入的调用元数据读取原会话标识，用工具通道凭据绑定该会话。模型不能通过工具参数设置归属。对不提供可信调用上下文的客户端，交互失败时仍可投递消息。设备持有人和本地适配器属于可信边界，不能据此防范已完全控制同一系统账户的恶意程序。
- [设备存储](../../plugin/vault.mjs)分别取用本人和工具通道。服务端[交互逻辑](../../server/agents.mjs)检查设备、调用上下文和请求归属。工具无法通过接口枚举本人条目或下载无关附件。撤销设备同时断开两个通道。
- 单向工具为 send_file、send_text、send_notification、send_report 和 send_chart。图表的 labels 与各系列等长，null 代表缺项。报告中的缺失附件不可下载。request_input 支持 form 和 question，控件包含 text、single、multi。cancel_request 只撤销未提交的原请求。get_response 在原调用方取回后回执，已回执的后续查询只返回状态。回执表示适配器已接收数据，不能证明模型已继续任务。
- 断线或证书异常时检查服务和受信证书。若设备已撤销，重新配对。工具字段中不要包含密钥。删除本地插件不会撤销服务端设备，可在其他设备上单独撤销。

协议参考 [Codex 插件打包](https://developers.openai.com/plugins/build/plugins)、[Codex App Server](https://developers.openai.com/codex/app-server/)、[MCP 传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)、[Windows 数据保护](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata)及 [Apple 钥匙串](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains)。
