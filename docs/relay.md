# 团队中继节点

流沙的团队共享由一个轻量中继服务承担。它只保存两类数据：

- 每个人发布的**项目进度投影**：项目、阶段、交付物状态、任务/子步骤待办，以及磁盘文件的“名称 + 所在服务 + 位置引用”。文件内容不会上传，团队页也不展示文件位置。
- **团队共享待办**：所有连接到同一工作区的人都可以新增、勾选或取消勾选，按更新时间最后写入者生效（LWW，同时间戳按 clientId 排序）。

中继不保存笔记、专注记录、复盘、到期事项、设置，也不包含本地文件内容。每个 Sandglass 的本地工作台仍是本机主数据；发布是单向快照，团队待办独立保存在中继。

## 启动

需要 Node 22+，无第三方依赖：

```bash
RELAY_TOKEN=换成长随机令牌 \
RELAY_DATA_DIR=./relay-data \
RELAY_PORT=8787 \
RELAY_HOST=0.0.0.0 \
node relay/server.mjs
```

或使用仓库脚本（默认读环境变量）：

```bash
RELAY_TOKEN=... npm run relay
```

数据按工作区保存为 `relay-data/workspace-<工作区>.json`，写入采用临时文件 + 改名。生产环境建议放在反向代理 HTTPS 后面，并定期备份该目录。

## 接口

除 `/health` 外都需要 `Authorization: Bearer <RELAY_TOKEN>`：

- `GET /api/workspaces/:workspace`：读取所有节点进度和团队待办。
- `PUT /api/workspaces/:workspace/sources/:sourceId`：发布/覆盖一个节点的进度投影；比中继旧会返回 409。
- `PUT /api/workspaces/:workspace/tasks/:taskId`：新增或更新团队待办；按 `updatedAt`、`clientId` 判断新旧，旧更新返回 409。

## 在流沙里使用

1. 打开侧栏「团队」页，填写中继地址、工作区、令牌和节点名称；配置只保存在本机 localStorage，不进入备份快照。
2. 点「发布本机进度」上传本机项目进度投影。
3. 在「团队共享待办」里共同新增/勾选任务；在「团队节点进度」查看所有节点发布的进度和未完成任务。
4. 之后要接 MinIO 等对象存储时，可把 `fileRefs` 的 `service`、`location` 映射到相应存储；当前版本只记录引用，不读写文件内容。

## 已知限制

- 单一共享令牌，没有按人权限和审计日志；不要把令牌提交进仓库或放进快照。
- 团队待办不做删除同步；只支持新增与状态/标题更新。
- 本机项目进度为手动发布快照，不会自动定时上传，也不会反向修改本地项目。
