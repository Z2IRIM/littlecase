# 私有服务运行与恢复

一套实例供一位所有者使用。只运行一个服务进程。服务、数据目录和网络入口都需要在发送设备关机后保持在线。选择受维护且已更新安全补丁的 Node.js 24 LTS 或更新的兼容版本。开发验证用 Node 24.14、npm 11.9 和内置 node:sqlite，后者在该环境仍标为实验性。构建机执行以下命令。

```sh
npm ci --ignore-scripts
npm run check
npm run build
```

使用已包含 `web/dist` 的服务源码压缩包时，可先核对 SHA-256，在新的专用目录解压，跳过 npm 安装和构建。确认 Node 版本合适后，从包根目录使用 `node server/admin.mjs` 代替下文的 `npm run admin --`，用 `node server/main.mjs` 启动。源码标识见包内 SOURCE_COMMIT.txt。服务运行时仅使用 Node 内置模块。

## 首次部署

在服务账户的环境中设置下列变量。不要把真实配置、证书或数据目录放入仓库。所有目录均由当前服务账户独占，使用操作系统权限和加密磁盘保护原件、数据库和备份。

| 环境变量 | 含义 |
| --- | --- |
| `LC_DATA` | 实例的绝对目录路径。父目录已存在，目标目录在初始化前应不存在。拒绝链接与 Web 子目录 |
| `LC_ORIGIN` | 与证书主机名一致的 HTTPS 站点根地址，包括非标准端口。客户端统一使用这个地址 |
| `LC_TLS_CERT` | 包含服务端证书和中间证书的 PEM 文件路径 |
| `LC_TLS_KEY` | 对应私钥文件路径，仅允许服务账户读取 |
| `LC_BIND` | 可选的绑定地址。省略时只监听本机。部署者根据受信网络明确设置，监听端口取自站点地址 |

1. 准备客户端信任的有效证书。使用代理时保留原始 Host，代理至服务的链路也使用经校验的 HTTPS。关闭事件流缓冲，允许长连接，上传限额应能容纳计划中的最大单件。不要记录请求正文、Cookie、授权头、私有路径或查询词。
2. 管理端执行 `npm run admin -- init <小时数> <单件MB数>`，用两个正整数替换占位符。1 MB 为 1,000,000 字节。没有隐含默认值。执行 `npm start` 启动服务。
3. 在使用相同环境的另一交互终端运行 `npm run admin -- pair`，在网页中输入设备名称和一次性配对码。配对码五分钟内有效，终端不应录屏或重定向。后续从已连接设备顶栏的连接状态进入设备管理，添加另一台设备或撤销已丢失的设备。
4. 使用两个浏览器配置文件核对双向收发和撤销。浏览器使用各自的安全 Cookie，清除站点数据会丢失本浏览器的连接。活跃连接后台续期，当前工程参数为 90 天有效、剩余不足 30 天续期。已经过期或被撤销的设备须重新配对。
5. 全部设备丢失时，从服务管理端执行 `npm run admin -- reset-connections --revoke-all` 撤销全部连接及未用配对码，再运行 `pair`。仅在确需重置所有设备时执行。

## 可选的 iPhone 推送

不开启时无需 Apple 开发者配置。服务不会连接 APNs，手机仍能主动刷新。开启时在服务运行环境中配置以下五项，重启服务，并从已签名的 iPhone 应用中主动开启提醒。

| 变量 | 值 |
| --- | --- |
| `LC_APNS_KEY` | APNs 私钥文件的绝对路径，仅限服务账户读取 |
| `LC_APNS_KEY_ID` 与 `LC_APNS_TEAM` | 密钥标识及团队标识 |
| `LC_APNS_TOPIC` | 主应用的 Bundle ID |
| `LC_APNS_ENV` | development 或 production，与签名后的权限一致 |

[推送服务](../../server/push.mjs)使用 HTTP/2 和 Apple 指定的提供方令牌。注册时从当前序号开始订阅新增条目，仅发送通用提醒与不携带授权的条目标识。未设置持久重试队列，服务中断或手机离线时不能保证送达。接口依据见 [Apple 推送请求](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns)。设备侧流程见 [iPhone 指南](../frontend/ios.md)。

## 文件和恢复

- 文件开始上传时锁定规则，落盘成功后计时。新请求在到期时立即失效，已有下载可继续。在线每 15 秒尝试清理，重启先复核。服务停止时运行 `npm run admin -- cleanup` 复核并查看各状态数量。`cleanup-failed` 表示磁盘清理仍待处理，应检查权限、占用与空间。记录保留，原件无法读取。
- 升级或备份前先停止服务，保留当前程序及锁文件。执行 `npm run admin -- backup <全新绝对目录>`。快照包含文字、交互等私人数据，排除配对码和连接凭据。备份独立于在线清理，部署者应限制访问并按自己的保留计划销毁旧副本。
- 恢复时将 `LC_DATA` 指向另一个全新位置，执行 `npm run admin -- restore <备份绝对目录>`。检查原件和到期时间，重新配对后再切换入口。过期原件不从备份恢复，旧设备凭据不会重新生效。回退时使用与快照匹配的应用版本，保留切换后新增数据待单独核对。
- 管理命令与服务共用数据库。备份、恢复和离线清理独占文件写入锁，不能覆盖已存在的目标目录。操作失败后不应启用不完整副本。

## 实现边界

- [HTTPS 入口](../../server/http.mjs)校验主机、来源、设备和工具通道。[设备连接](../../server/devices.mjs)管理一次性配对、撤销与续期。[事件流](../../server/events.mjs)只传状态变更，客户端回查真实内容。
- [数据库](../../server/data.mjs)使用 SQLite 外键和事务。首次打开版本 1 的实例时自动在事务中增加空的通知表并升级到版本 2。未知版本拒绝启动。升级前使用旧程序停服备份，回退须连同旧版数据恢复。版本 2 的离线快照排除设备推送令牌。
- [时间流](../../server/inbox.mjs)先过滤再分页，操作标识用来核对重试。[文件](../../server/files.mjs)以内部标识定位，先记录临时对象，写完再发布。[离线快照](../../server/maintenance.mjs)在新目录中重建副本。
- [React 收件箱](../../web/src/main.tsx)保留连接、选中状态和草稿。列表查询、投递和详情分别在 Timeline、Transfers、Compose 和 Detail 内处理。配对和撤销由 Connection 处理。当前业务视图未抽取新的通用组件。

设备添加和撤销路径参考 [Signal 的已关联设备管理](https://support.signal.org/hc/en-us/articles/360007320551-Linked-Devices)，LittleCase 支持服务器管理端恢复。文件预览与下载边界参照 [OWASP 上传安全指南](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)。
