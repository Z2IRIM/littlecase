# 私有服务运行与恢复

一套实例供一位所有者使用。只运行一个服务进程。服务、数据目录和网络入口都需要在发送设备关机后保持在线。选择受维护且已更新安全补丁的 Node.js 24 LTS 或更新的兼容版本。开发验证用 Node 24.14、npm 11.9 和内置 node:sqlite，后者在该环境仍标为实验性。

## 用桌面应用部署

1. 准备独立 Linux VPS，建议 Ubuntu 24.04，支持 x64 或 ARM64。需要 Python 3.9 以上、OpenSSL、systemd、至少 2 GB 可用空间和可用的 root 或免交互 sudo。桌面端需要系统 OpenSSH。请将域名的 A 和 AAAA 记录指向该主机。
2. 在[桌面端](../frontend/desktop.md)选择「部署到我的 VPS」。可复用已信任的 SSH 配置。手填连接时通过 VPS 控制台独立核对 ED25519 指纹，支持系统密钥、选择密钥文件或由原生窗口按次询问密码。已有固定指纹变更时先在提供商处核对。切勿关闭身份检查。
3. 确认域名、端口和首次建库的文件规则。向导预填 24 小时和 100 MB，仅在确认首次部署时生效。已有实例走连接路径，保留原规则与数据。已有 Docker 和 Compose v2 时直接使用，缺少组件时仅支持使用 Ubuntu 软件源安装确认页列出的组件。
4. 80 和 443 空闲时，[部署程序](../../control/provision.py)使用固定摘要的 Node 和 Caddy 镜像配置自动 HTTPS。已有网站占用端口时保留原站点，可选择自行接入反向代理。将域名转发到本机 `https://127.0.0.1:18443`，信任 `/opt/littlecase/tls/upstream.crt`，保留 Host、事件流和上传大小，代理应在本机 443 也能通过该域名完成 TLS 校验。应用上游仅绑定回环。
5. 等待证书或中断时选择「继续上次部署」。重新探测同一实例，沿用远端保存的安装进度与原数据库。成功后电脑自动配对，可直接生成二维码添加手机。更换电脑用「找回服务管理权限」，找不到实例时直接返回。连接未完成时先检查服务与授权，再决定是否重新操作。

日常维护见[私有管理页](./console.md)，升级条件与回退见[交付记录](../planning/unified-release.md)。部署参考 [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https)、[反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)和 [Ubuntu Compose v2](https://packages.ubuntu.com/noble/docker-compose-v2)。

## 单独运行 API

0.4.0 默认只提供 API。手动运行 API 仅需要 `server/` 和 Node 内置模块，启用桌面管理还需要上述受管布局。核对发行包 SHA-256 后解压到新目录。从包根目录直接使用 `node server/admin.mjs` 代替下文的 `npm run admin --`，以 `node server/main.mjs` 启动。非 API 路径返回空白 404，匿名访问 `/api/session` 返回 401。桌面客户端在本机加载界面，无需公网首页。

从源码构建桌面客户端时，在构建机执行以下命令。

```sh
npm ci --ignore-scripts
npm run check
npm run build
```

旧站点如明确需要保留浏览器访问，需另行构建并部署匹配的 `web/dist`，且显式设置 `LC_WEB=1` 后重启。此操作会在站点开放网页客户端、网页配对和 Cookie 会话。常规 VPS 部署保持关闭，管理页始终独立。

## 首次部署

已安装[私有管理页](./console.md)的实例可以直接在「设备授权」生成首个配对码。以下命令行入口继续可用。二维码和手动码共用同一份一次性邀请，扫码后仍需在目标设备上确认连接。管理入口不经公网反代。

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
3. 在使用相同环境的另一交互终端运行 `npm run admin -- pair`，在客户端输入 HTTPS 服务根地址、设备名称和一次性配对码。配对码五分钟内有效，终端不应录屏或重定向。后续从已连接设备顶栏的连接状态进入设备管理，添加另一台设备或撤销已丢失的设备。
4. 使用两台设备分别配对，核对双向收发和撤销。活跃连接后台续期，当前工程参数为 90 天有效、剩余不足 30 天续期。已经过期或被撤销的设备须重新配对。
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
- Web 与桌面共用同一重连逻辑。每个已连接视图同时只保留一条事件流。遇到停服等错误，主动关闭旧订阅，按 3、6、12、24、30 秒间隔恢复，之后最多间隔 30 秒。手动重连和恢复前台可立即重试。按最后收到的事件序号补变更，普通会话查询不会抢先推进序号。日志只保留最近 1000 个变更，超出时重新查询当前内容，无法保证补发所有历史通知。服务端撤销后终止重试。参见 [HTML 事件流连接规则](https://html.spec.whatwg.org/multipage/server-sent-events.html)。

设备添加和撤销路径参考 [Signal 的已关联设备管理](https://support.signal.org/hc/en-us/articles/360007320551-Linked-Devices)，LittleCase 支持服务器管理端恢复。文件预览与下载边界参照 [OWASP 上传安全指南](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)。
