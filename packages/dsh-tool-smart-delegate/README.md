# dsh-tool-smart-delegate

智能子代理委派工具（host-only 插件）：让主代理在调用时按任务为每个子代理指定
模型路由与推理等级，适合配合开发文档中的「任务类型 → 模型/推理等级」策略。

## 能力

- 模型工具 `smart_delegate`：`task`（必填）+ 可选 `provider` / `model` /
  `reasoning_effort`（`off` | `high` | `max`）/ `run_in_background`。
- 模型路由通过 `ctx.subagents.start()` 的 `agentOptions` 下发，推理等级通过
  `agent/request` waterfall（官方"替换冻结调用配置"扩展点）注入子代理请求，
  作用域限定在该子代理，不影响主代理与其他会话。
- 派生前用 `llm.listProviders()` / `llm.resolveCallConfig()` 校验路由与推理等级，
  非法组合直接拒绝，不消耗额度。
- 缺省行为与内置 subagent 一致：provider/model 继承主代理路由，
  reasoning_effort 用所选模型的适配器默认。

## 挂载

```
dsh plugin --profile <name> add link:~/code/dsh-web-ui/packages/dsh-tool-smart-delegate
```

或经 `dsh-web-ui-all` 聚合包（aggregate.yml 已收录本包）一并安装。
重启 DSH 后生效；本包无浏览器半区（`src/client/index.ts` 为空桩）。

## 开发

```
pnpm --filter @linxin666/dsh-tool-smart-delegate build
```

仅基于官方 NPM SDK（`@deepseek-ai/*`），不修改 DSH 源码。
