/**
 * dsh-tool-smart-delegate — host half. Registers the `smart_delegate` model
 * tool: the main agent delegates a task to a subagent while explicitly
 * choosing the child's provider/model route and reasoning effort
 * (off | high | max), e.g. from a per-task-type strategy in the development
 * documentation.
 *
 * Mechanics (all official runtime seams, no dsh source changes):
 * - the child route is set through the `ctx.subagents.start()` request
 *   `agentOptions` (provider/model), which `resolveChildAgentOptions` merges
 *   over the parent route;
 * - the reasoning effort rides the `agent/request` waterfall — the documented
 *   "replace the frozen call configuration" extension point. A scoped
 *   listener installed on the child's own context rewrites only that child's
 *   requests; a root-level fallback map keyed by child session id covers any
 *   dispatch anomaly and is cleaned on `subagent/end`;
 * - before spawning, the route is validated with `ctx.llm.listProviders()`
 *   and — when an effort is requested — `ctx.llm.resolveCallConfig()`, so an
 *   unsupported model or effort rejects without spending quota.
 *
 * The plugin has no browser half: `src/client/index.ts` is an empty stub so
 * the shared clientBundle build stays uniform, and the package declares no
 * `dsh.client`, so the GUI never loads it.
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only: pulls the agent Events merge (agent/request) into ctx.on.
import type {} from '@deepseek-ai/dsh-agent'
import type { ContentBlock, LlmCallConfig } from '@deepseek-ai/dsh-llm'
// Type-only: pulls the subagent Events merge (subagent/start|end).
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'

/** Stable cordis plugin name. */
export const name = 'dsh-tool-smart-delegate'

/** Services required before the tool can mount. */
export const inject = ['subagents', 'tools', 'systemPrompt']

/** Supported reasoning levels, matching the DeepSeek adapter vocabulary. */
const EFFORTS = ['off', 'high', 'max'] as const
type Effort = (typeof EFFORTS)[number]

/** Order of the announcement section within the tool-guidance band. */
const SECTION_ORDER = 150

/** Model-facing announcement: what the tool is for and how to choose values. */
export const SMART_DELEGATE_GUIDANCE =
  '本机已安装 dsh-tool-smart-delegate 插件（智能子代理委派）：工具 `smart_delegate` 可让主代理按任务指定子代理的模型与推理等级。' +
  '用法：先读开发文档中的模型策略（若有「任务类型 → 模型/推理等级」对照表则按其选择），再调用 `smart_delegate`，' +
  '传 `provider`/`model` 指定子代理模型路由（缺省继承当前模型），传 `reasoning_effort` 指定推理等级（off=不思考最快最省，high=均衡，max=深度思考最慢最贵；缺省用所选模型的适配器默认）。' +
  '建议：机械/格式化/检索类子任务用便宜快模型 + off/high；架构设计/复杂分析/方案评审用强模型 + max。' +
  '子代理继承当前会话的工作区与预设，任务 prompt 可直接引用工作区文件路径。' +
  '非法路由在派生前即被拒绝，不会消耗额度。用户提到「按模型派发子代理 / 指定推理等级 / 智能委派」时即指本插件，请据此协作。'

/** Job-service surface actually used (avoid importing the whole contract). */
interface JobLike {
  start(spec: {
    kind: string
    label: string
    owner: { id: string }
    run: () => {
      cancel: (reason?: string) => void
      done: Promise<unknown>
    }
  }): string
}

/** LLM-service surface actually used. */
interface LlmLike {
  listProviders(): { id: string }[]
  resolveCallConfig(config: { provider: string; model: string; reasoningEffort?: string }, signal?: AbortSignal): Promise<unknown>
}

/** Shape of the run returned by ctx.subagents.start(). */
interface RunLike {
  id: string
  localAgent?: { ctx: Context } | undefined
  result: Promise<{ output: ContentBlock[]; stopReason: string }>
}

/** One child-session override applied by the agent/request waterfalls. */
interface Override {
  provider: string
  model: string
  effort?: Effort
}

/** Read the in-process spawn provider name (fallback: any registered provider). */
function providerNameOf(ctx: Context): string {
  const registry = ctx.get('subagents') as { list(): string[] } | undefined
  if (registry === undefined) return ''
  const list = registry.list()
  return list.includes('spawn') ? 'spawn' : list[0] ?? ''
}

/** Rewrite one frozen call config with the child override (spread keeps it unfrozen). */
function applyOverride(base: LlmCallConfig, ov: Override): LlmCallConfig {
  const nextConfig: LlmCallConfig = { ...base, provider: ov.provider, model: ov.model }
  if (ov.effort !== undefined) {
    nextConfig.reasoningEffort = ov.effort as LlmCallConfig['reasoningEffort']
  }
  return nextConfig
}

/** Scoped agent/request listener: rewrite only this child's requests. */
function scopedRequestListener(override: Override) {
  return (payload: { agent: { id: string } }, next: () => Promise<LlmCallConfig>) => {
    return Promise.resolve(next()).then((base) => applyOverride(base, override))
  }
}

/** Mount the smart_delegate tool and its request-routing listeners. */
export function apply(ctx: Context): (() => void) | void {
  const llm = ctx.get('llm') as LlmLike | undefined
  const jobs = ctx.get('jobs') as JobLike | undefined
  const registry = ctx.get('subagents') as { start(name: string, req: object): Promise<RunLike> } | undefined
  if (registry === undefined) return

  // child session id -> override; root fallback for the agent/request rewrite.
  const overrides = new Map<string, Override>()

  // Root-level fallback: keyed by child session id, so only the target
  // child's requests are rewritten. The primary path is the scoped listener
  // installed on the child's own context after start() resolves.
  const disposeRootListener = ctx.on(
    'agent/request',
    (payload: { agent: { id: string } }, next: () => Promise<LlmCallConfig>) => {
      const ov = overrides.get(payload.agent.id)
      if (ov === undefined) return next()
      return Promise.resolve(next()).then((base) => applyOverride(base, ov))
    },
  )

  // Cleanup: drop the override once the child settles (scoped listeners are
  // unwound by the child's own disposal).
  const disposeEndListener = ctx.on('subagent/end', (info: { id: string }) => {
    overrides.delete(info.id)
  })

  // Announce the capability to every agent in this composition.
  const disposeSection = ctx.systemPrompt.section({
    name: 'plugin:dsh-tool-smart-delegate',
    order: SECTION_ORDER,
    text: SMART_DELEGATE_GUIDANCE,
  })

  const outputText = (blocks: ContentBlock[]): string =>
    blocks
      .filter((block): block is ContentBlock & { text: string } => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim()

  /** Start one child and stage its override on both rewrite paths. */
  const startWithOverride = async (request: object, signal: AbortSignal, override: Override): Promise<RunLike> => {
    const run = await registry.start(providerNameOf(ctx), { ...request, signal })
    overrides.set(run.id, override)
    if (run.localAgent !== undefined) {
      run.localAgent.ctx.on('agent/request', scopedRequestListener(override))
    }
    return run
  }

  const tool = defineTool({
    name: 'smart_delegate',
    description:
      'Delegate a task to a subagent with an explicitly chosen model route and reasoning effort. ' +
      'Use when the development documentation defines a per-task-type model strategy: pick a cheap/fast model (reasoning_effort off or high) for mechanical subtasks and a stronger model with reasoning_effort max for complex analysis, planning, or design. ' +
      'provider/model default to the current agent route when omitted; reasoning_effort defaults to the selected model adapter default when omitted. ' +
      'The child inherits this conversation workspace and preset, so the task prompt can reference workspace file paths. ' +
      'Invalid provider routes are rejected before spawning; unsupported efforts are validated through the model adapter before spawning.',
    parameters: {
      task: {
        type: 'string',
        required: true,
        description:
          "The complete, self-contained task for the subagent. It does not share this conversation's context, so include everything it needs (workspace file paths are fine).",
      },
      description: {
        type: 'string',
        description: 'A short (3-5 word) label for the delegated task, for display.',
      },
      provider: {
        type: 'string',
        description: "Registered provider route for the subagent (e.g. opencode-go, aliyun, kiro). Defaults to the current agent's provider.",
      },
      model: {
        type: 'string',
        description: "Model id accepted by the chosen provider (e.g. deepseek-v4-pro, deepseek-v4-flash). Defaults to the current agent's model.",
      },
      reasoning_effort: {
        type: 'string',
        enum: [...EFFORTS],
        description:
          'Reasoning level for the subagent: off (no extended thinking, fastest/cheapest), high (balanced), max (deepest reasoning, slowest/most expensive). Defaults to the selected model adapter default.',
      },
      run_in_background: {
        type: 'boolean',
        description: 'Start as a background job and return a job id (collect with job_output, stop with job_kill). Defaults to false.',
      },
    },
    output: {
      schema: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'background' },
              jobId: { type: 'string', required: true },
            },
          },
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', required: true, const: 'foreground' },
              runId: { type: 'string', required: true },
              output: { type: 'string', required: true },
              stopReason: { type: 'string', required: true },
            },
          },
        ],
      },
      render: (_args, value: { kind: string; jobId?: string; runId?: string; output?: string; stopReason?: string }) => [
        {
          type: 'text',
          text:
            value.kind === 'background'
              ? `started background smart subagent job ${value.jobId ?? ''}`
              : `smart subagent ${value.runId ?? ''} finished (${value.stopReason ?? ''}):\n${value.output ?? ''}`,
        },
      ],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const parent = exec.agent
      if (parent === undefined) throw new Error('smart_delegate requires a calling agent')
      const provider = args.provider ?? parent.options?.provider
      const model = args.model ?? parent.options?.model
      const effort = args.reasoning_effort
      if (provider === undefined || model === undefined) {
        throw new Error('smart_delegate: no provider/model route - pass provider and model explicitly or run from an agent with a configured route')
      }
      if (effort !== undefined && !EFFORTS.includes(effort)) {
        throw new Error(`smart_delegate: reasoning_effort must be one of ${EFFORTS.join(' | ')}, got "${effort}"`)
      }
      if (llm !== undefined) {
        const providers = llm.listProviders()
        if (!providers.some((entry) => entry.id === provider)) {
          throw new Error(
            `smart_delegate: provider "${provider}" is not registered; available: ${providers.map((entry) => entry.id).join(', ') || '(none)'}`,
          )
        }
        if (effort !== undefined) {
          try {
            await llm.resolveCallConfig({ provider, model, reasoningEffort: effort }, exec.signal)
          } catch (error) {
            throw new Error(
              `smart_delegate: route ${provider}/${model} rejected reasoning_effort="${effort}": ${error instanceof Error ? error.message : String(error)}`,
            )
          }
        }
      }
      const label = args.description ?? 'smart delegate'
      const request = {
        label,
        prompt: [{ type: 'text', text: args.task }] as ContentBlock[],
        parent,
        agentOptions: { provider, model },
        maxDepth: 3,
      }
      const override: Override = { provider, model, ...(effort !== undefined ? { effort } : {}) }

      if (args.run_in_background === true) {
        if (jobs === undefined) throw new Error('smart_delegate: background jobs unavailable (no jobs service)')
        const controller = new AbortController()
        const jobId = jobs.start({
          kind: 'subagent',
          label,
          owner: parent,
          run: () => ({
            cancel: (reason?: string) => controller.abort(reason ?? 'smart delegate job killed'),
            done: startWithOverride(request, controller.signal, override).then(
              async (run) => {
                const result = await run.result
                overrides.delete(run.id)
                if (result.stopReason === 'completed') {
                  return { status: 'completed', output: outputText(result.output) }
                }
                return {
                  status: result.stopReason === 'aborted' ? 'killed' : 'failed',
                  detail: String(result.stopReason),
                }
              },
              (error) => ({
                status: 'failed',
                detail: error instanceof Error ? error.message : String(error),
              }),
            ),
          }),
        })
        return { kind: 'background' as const, jobId }
      }

      const run = await startWithOverride(request, exec.signal, override)
      const result = await run.result
      overrides.delete(run.id)
      return { kind: 'foreground' as const, runId: run.id, stopReason: result.stopReason, output: outputText(result.output) }
    },
  })

  const disposeTool = ctx.tools.register(tool)
  return () => {
    disposeSection()
    disposeTool()
    disposeRootListener()
    disposeEndListener()
  }
}
