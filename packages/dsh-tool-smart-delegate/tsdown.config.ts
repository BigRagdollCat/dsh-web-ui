/**
 * Standalone build config for the dsh-tool-smart-delegate plugin.
 *
 * Uses the repo's shared client-bundle preset (shared/tsdown.client.ts):
 * node-half lib/ (the smart_delegate tool + routing listeners) plus the
 * browser bundle lib/client.js. The client entry is the empty stub at
 * src/client/index.ts — the package declares no `dsh.client`, so the GUI
 * never loads it.
 */
import { clientBundle } from '../../shared/tsdown.client.ts'

export default clientBundle('@linxin666/dsh-tool-smart-delegate', ['src/index.ts', 'src/invariant.ts'], {
  libExternal: [
    '@deepseek-ai/cordis',
    '@deepseek-ai/dsh-agent',
    '@deepseek-ai/dsh-jobs',
    '@deepseek-ai/dsh-llm',
    '@deepseek-ai/dsh-subagent',
    '@deepseek-ai/dsh-system-prompt',
    '@deepseek-ai/dsh-tools',
  ],
})
