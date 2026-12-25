# 团队中继节点：部署与接入

流沙的团队共享由一个轻量中继服务承担。它只保存两类数据：

- 每个人发布的**项目进度投影**：项目、阶段、交付物状态、任务/子步骤待办，以及磁盘文件的“名称 + 所在服务 + 位置引用”。文件内容不会上传，团队页也不展示文件位置。
- **团队共享待办**：所有连接到同一工作区的人都可以新增、勾选或取消勾选，按更新时间最后写入者生效（LWW，同时间戳按 clientId 排序）。

中继不保存笔记、专注记录、复盘、到期事项、设置，也不包含本地文件内容。每个 Sandglass 的本地工作台仍是本机主数据；发布是单向快照，团队待办独立保存在中继。

## 快速启动（本机验证）

需要 Node 22+，无第三方依赖：

```bash
cd relay
RELAY_TOKEN=请换成长随机令牌 \
RELAY_DATA_DIR=../relay-data \
RELAY_PORT=8787 \
RELAY_HOST=127.0.0.1 \
node server.mjs
```

或从仓库根目录：

```bash
RELAY_TOKEN=请换成长随机令牌 \
RELAY_DATA_DIR=./relay-data \
RELAY_PORT=8787 \
RELAY_HOST=127.0.0.1 \
npm run relay
```

健康检查：

```bash
curl http://127.0.0.1:8787/health
# {"ok":true}
```

## 正式部署

### 准备

- 一台能被团队成员访问的服务器（建议 Linux）。
- 一个域名并配置 HTTPS（可用 Nginx / Caddy / 反向代理终止 TLS）。
- 一个长随机令牌，例如 `openssl rand -hex 32`。**不要提交到仓库或写进备份**。
- 持久化目录，例如 `/var/lib/sandglass-relay`，只给运行服务的账户读写权限。

### 方式一：systemd 直接运行

先保证服务器有 Node 22+，把仓库放到 `/opt/sandglass`，然后创建 `/etc/sandglass-relay.env`（权限设为 `600`）：

```ini
RELAY_TOKEN=替换为长随机令牌
RELAY_DATA_DIR=/var/lib/sandglass-relay
RELAY_PORT=8787
RELAY_HOST=127.0.0.1
```

创建 `/etc/systemd/system/sandglass-relay.service`：

```ini
[Unit]
Description=Sandglass team relay
After=network.target

[Service]
WorkingDirectory=/opt/sandglass
EnvironmentFile=/etc/sandglass-relay.env
ExecStart=/usr/bin/node relay/server.mjs
Restart=on-failure
User=sandglass
Group=sandglass

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now sandglass-relay
sudo systemctl status sandglass-relay
```

`RELAY_HOST=127.0.0.1` 配合下面的 Nginx HTTPS 暴露；如果想让中继直接对外监听，改成 `0.0.0.0`，但必须自行做好防火墙与 TLS。

### 方式二：Docker

仓库提供 `relay/Dockerfile`，在仓库根目录构建：

```bash
docker build -t sandglass-relay ./relay
docker volume create sandglass-relay-data

docker run -d --name sandglass-relay --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v sandglass-relay-data:/data \
  -e RELAY_TOKEN=替换为长随机令牌 \
  sandglass-relay
```

用 Compose 时：

```yaml
services:
  relay:
    build:
      context: ./relay
      dockerfile: Dockerfile
    restart: unless-stopped
    ports:
      - "127.0.0.1:8787:8787"
    environment:
      RELAY_TOKEN: 替换为长随机令牌
    volumes:
      - relay-data:/data

volumes:
  relay-data:
```

### Nginx HTTPS 反向代理示例

```nginx
server {
    listen 443 ssl http2;
    server_name relay.example.com;

    ssl_certificate     /etc/letsencrypt/live/relay.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/relay.example.com/privkey.pem;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

服务端限制请求体最多 1 MB；投影过大时先缩减项目/任务数量或分批发布。

### HTTPS 与自签证书

生产环境应让中继只监听 `RELAY_HOST=127.0.0.1`，由 Nginx 在 443 终止 TLS 后反代；不要在公网直接暴露明文 8787。没有域名或无法用 HTTP-01 申请正式证书时，可生成带公网 IP SAN 的自签 CA 和服务端证书，并把 CA 分发给团队成员安装到系统受信任根证书：

```bash
# 服务端
openssl req -x509 -newkey rsa:4096 -nodes -days 3650 -keyout ca.key -out ca.crt -subj "/CN=Sandglass Relay CA"
printf 'subjectAltName=IP:服务器公网IP\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' > san.cnf
openssl req -newkey rsa:4096 -nodes -keyout server.key -out server.csr -subj "/CN=服务器公网IP"
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 365 -extfile san.cnf
```

Nginx 指向 `server.crt` / `server.key`，客户端信任 `ca.crt`：

- Windows：`certutil -addstore -user Root ca.crt`
- macOS：`sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.crt`
- Linux：复制到 `/usr/local/share/ca-certificates/` 后执行 `sudo update-ca-certificates`

随后 Sandglass 团队页地址填 `https://服务器公网IP`（或映射后的外部端口）。自签证书需在每台客户端先信任 CA，否则 WebView 会拒绝连接；有正式域名时优先用 Let's Encrypt 等公共 CA。

也可以把中继挂在子路径，例如 Nginx 配置 `location /sandglass/relay/ { proxy_pass http://127.0.0.1:8787/; }`（`proxy_pass` 末尾斜杠会剥掉前缀）；Sandglass 团队页的中继地址填 `https://服务器公网IP:端口/sandglass/relay`，客户端会把接口拼成 `.../sandglass/relay/api/workspaces/...`。

### 运维、备份与升级

- 数据文件按工作区保存为 `${RELAY_DATA_DIR}/workspace-<工作区>.json`，写入采用临时文件 + 改名。
- 备份整个数据目录即可；定期复制到独立位置。
- 日志由 systemd / Docker 收集；不要把令牌写进日志或命令历史。
- 升级：替换 `relay/server.mjs`（或重建镜像）后重启进程；数据文件向后兼容。
- 轮换令牌：更新环境变量/容器环境并重启，然后所有 Sandglass 团队页更新令牌。

## 在 Sandglass 里接入

1. 打开桌面端侧栏「团队」页。
2. 填写：
   - **中继地址**：如 `https://relay.example.com`（本机验证可填 `http://127.0.0.1:8787`）
   - **工作区**：团队约定的名字，只能包含字母、数字、`_`、`-`，如 `team`
   - **节点名称**：这台电脑/这位成员显示的来源名
   - **访问令牌**：与服务端 `RELAY_TOKEN` 一致
3. 点「连接」。Sandglass 会读取工作区已有的节点进度和团队待办。地址与令牌只保存在本机 localStorage，**不会写进备份快照**。
4. 点「发布本机进度」，上传本机项目进度投影（项目、阶段、交付物状态、任务/子步骤、文件位置引用）。
5. 在「团队共享待办」里新增事项或勾选/取消完成；所有连接同一工作区的成员都能看到最新状态。
6. 在「团队节点进度」查看各成员节点发布的项目进度与未完成待办。

### 工作区划分

- 同一工作区 = 同一份共享视图和同一批团队待办。
- 不同工作区互不可见；升级/测试可用不同工作区名隔离。
- 遇到过期的版本覆盖冲突（HTTP 409）时，先在团队页点「刷新」或重新发布，避免用旧进度覆盖新进度。

## 给服务器上的 Agent 提供 MCP

`relay/mcp.mjs` 是零依赖的 stdio MCP 服务，直接把中继里的项目进度投影和团队共享待办暴露给 MCP 客户端（Claude Code、Codex、Pi 等）：

- `get_team_workspace`：读取所有节点发布的进度和团队待办，可用 `include_done` 只看未完成
- `add_team_task`：新增团队共享待办
- `update_team_task`：按 `task_id` 改标题或完成状态

环境变量：

- `RELAY_URL`：如 `https://relay.example.com/sandglass/relay` 或本机 `https://127.0.0.1/sandglass/relay`
- `RELAY_WORKSPACE`：工作区名，如 `team`
- `RELAY_TOKEN`：访问令牌；或改用 `RELAY_ENV_FILE=/path/to/relay.env` 从环境文件读取，避免在客户端配置里重复写令牌
- `RELAY_CLIENT_ID`（可选）：写操作标识，默认 `mcp-<主机名>`
- 自签证书时加 `NODE_EXTRA_CA_CERTS=/path/to/ca.crt`

本地运行 `npm run relay:mcp`。MCP 客户端配置示例：

```json
{
  "mcpServers": {
    "sandglass-relay": {
      "type": "stdio",
      "command": "/usr/bin/node",
      "args": ["/opt/sandglass/relay/mcp.mjs"],
      "env": {
        "RELAY_URL": "https://relay.example.com/sandglass/relay",
        "RELAY_WORKSPACE": "team",
        "RELAY_ENV_FILE": "/etc/sandglass-relay.env"
      },
      "enabled": true
    }
  }
}
```

修改客户端 MCP 配置后需要重新加载或重启对应 Agent 会话，新工具才会出现。

## 接口速查

除 `/health` 外都需要 `Authorization: Bearer <RELAY_TOKEN>`：

- `GET /health`：健康检查，无需令牌。
- `GET /api/workspaces/:workspace`：读取所有节点进度和团队待办。
- `PUT /api/workspaces/:workspace/sources/:sourceId`：发布/覆盖一个节点的进度投影；比中继旧会返回 409。
- `PUT /api/workspaces/:workspace/tasks/:taskId`：新增或更新团队待办；按 `updatedAt`、`clientId` 判断新旧，旧更新返回 409。

示例：

```bash
RELAY=https://relay.example.com
TOKEN=替换为令牌

curl -H "Authorization: Bearer $TOKEN" "$RELAY/api/workspaces/team"

curl -X PUT "$RELAY/api/workspaces/team/tasks/team-1" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"title":"整理周报","done":false,"updatedAt":1760000000000,"clientId":"src-a"}'
```

## 常见问题

- **401 令牌不对**：检查服务端 `RELAY_TOKEN` 与 Sandglass 里填写的令牌是否一致；服务端修改后需重启。
- **连不上/超时**：确认域名解析、HTTPS 证书、反向代理转发到 `127.0.0.1:8787`，以及服务器防火墙。
- **409 旧版本**：中继上已有更新的数据；刷新后再操作即可。
- **团队页看不到某个项目**：发送方需要点「发布本机进度」，且该项目属于本机工作台。
- **之后要接 MinIO 等对象存储**：可把发布投影里的 `fileRefs`（`service`、`location`）映射到对象存储；当前版本只记录位置引用，不读写文件内容。

## 已知限制

- 单一共享令牌，没有按人权限和审计日志；不要把令牌提交进仓库或放进快照。
- 团队待办不做删除同步；只支持新增与状态/标题更新。
- 本机项目进度为手动发布快照，不会自动定时上传，也不会反向修改本地项目。
- 磁盘文件只保留位置引用，不上传、不同步、不展示文件内容。
