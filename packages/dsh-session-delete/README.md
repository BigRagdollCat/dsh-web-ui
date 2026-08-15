# dsh-session-delete

DSH Web GUI 插件：在会话标题栏提供「删除会话」入口，**永久删除**一个对话（默认连同其子代理会话），包括：

- 会话日志目录（`~/.dsh/sessions/<workspace>/<session-id>/`，经官方 `SessionPersistence.locate` 定位、`readRaw` 校验后删除）
- 工作区注册表成员（`ctx.workspaceRegistry` 的 `detachSession`）
- 持久化投影缓存记录（`session_projcache` domain 表删除）

全部走官方 NPM SDK 服务，**不修改任何 DSH 源码**；挂载方式为 profile bundle patch（`cordis.patch.yml`）+ profile node_modules 链接。

## 用法

打开任意对话，标题栏右侧出现「删除会话」按钮：

1. 第一次点击进入确认态（提示"将连同子代理会话一起永久删除，不可恢复"）；
2. 再次点击「确认删除」执行；成功后页面自动刷新，该对话从列表与打开状态中消失。

限制与保护：

- **运行中的会话拒绝删除**（agent 正在执行时按钮禁用，宿主也会返回错误）；
- 空白会话（未发过消息）不显示删除按钮；
- 删除不可恢复——请谨慎操作；
- 已归档（`archivedSessionIds`）会话的归档位保留为无害的幽灵 id，重启后由注册表自愈；SQLite 查询索引（若启用）会在下次对账时自动清理。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/dsh-session-delete/delete` | 请求体 `{ sessionId, includeSubagents? }`；成功返回 `{ ok: true, deleted: string[] }` |

路由仅限 loopback（127.0.0.1 / localhost），与官方配对路由同一信任围栏。

## 开发

```sh
pnpm install                 # workspace 链接（仓库根）
pnpm --filter @linxin666/dsh-session-delete build
node scripts/link-profile.mjs   # 链接进 ~/.dsh/profiles/node_modules/@linxin666/
```

重启 `dsh web` 后生效。宿主半区 `src/index.ts`（引擎 + 路由），浏览器半区 `src/client/index.ts`（标题栏动作）。

## 仓库位置

dsh-web-ui 插件全家桶仓库 `packages/dsh-session-delete`，经 `dsh-web-ui-all` 聚合包一键安装。
