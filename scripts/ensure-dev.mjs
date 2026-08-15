#!/usr/bin/env node
/**
 * One-shot local-dev bootstrap for dsh-web-ui:
 *   1) pnpm install (complete, policy-safe)
 *   2) link all family packages into ~/.dsh/profiles/node_modules/@linxin666
 *   3) doctor-dev health check
 *
 * Usage:
 *   node scripts/ensure-dev.mjs
 *   pnpm run ensure-dev
 */
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..')

function run(label, command, args, opts = {}) {
  console.log(`\n[ensure-dev] ▶ ${label}`)
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...opts,
  })
  if (result.status !== 0) {
    console.error(`[ensure-dev] ${label} failed (exit ${result.status ?? 'null'})`)
    process.exit(result.status ?? 1)
  }
}

function main() {
  console.log(`[ensure-dev] repo: ${REPO_ROOT}`)
  // Prefer local pnpm; fall back to corepack/pnpm on PATH.
  run('pnpm install', 'pnpm', ['install'])
  run('link profile packages', 'node', ['scripts/link-profile.mjs'])
  run('doctor', 'node', ['scripts/doctor-dev.mjs'])
  console.log('\n[ensure-dev] done. You can start: dsh web')
}

main()
