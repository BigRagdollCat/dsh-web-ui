#!/usr/bin/env node
/**
 * Local-dev health check for dsh-web-ui plugins linked into a dsh profile.
 *
 * Catches the failure modes that previously made `dsh web` unbootable:
 *  1. Incomplete pnpm install (virtual store present, package node_modules empty)
 *  2. Runtime imports not resolvable from package lib/index.js
 *  3. Family packages missing from ~/.dsh/profiles/node_modules/@linxin666
 *  4. Runtime-only deps (e.g. schemastery) declared only as devDependencies
 *
 * Usage:
 *   node scripts/doctor-dev.mjs           # report + non-zero exit on failure
 *   node scripts/doctor-dev.mjs --quiet   # only print failures
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(SCRIPT_DIR, '..')
const QUIET = process.argv.includes('--quiet')
const FAMILY_SCOPE = '@linxin666/'

const failures = []
const warnings = []

function ok(msg) {
  if (!QUIET) console.log(`[doctor] ok  ${msg}`)
}
function fail(msg) {
  failures.push(msg)
  console.error(`[doctor] FAIL ${msg}`)
}
function warn(msg) {
  warnings.push(msg)
  console.warn(`[doctor] warn ${msg}`)
}

function listFamilyPackages() {
  const found = []
  for (const root of [join(REPO_ROOT, 'packages'), join(REPO_ROOT, 'packages', 'skins')]) {
    if (!existsSync(root)) continue
    for (const entry of readdirSync(root).sort()) {
      const dir = join(root, entry)
      const pkgJson = join(dir, 'package.json')
      if (!existsSync(pkgJson)) continue
      let pkg
      try { pkg = JSON.parse(readFileSync(pkgJson, 'utf8')) } catch { continue }
      if (pkg.name?.startsWith(FAMILY_SCOPE)) found.push({ name: pkg.name, dir, pkg })
    }
  }
  return found
}

/** Packages whose lib/index.js is loaded by the dsh host at boot. */
function hostEntryPackages(packages) {
  return packages.filter(({ dir }) => existsSync(join(dir, 'lib', 'index.js')))
}

function checkInstallLayout() {
  const modulesYaml = join(REPO_ROOT, 'node_modules', '.modules.yaml')
  const pnpmStore = join(REPO_ROOT, 'node_modules', '.pnpm')
  if (!existsSync(pnpmStore)) {
    fail('node_modules/.pnpm missing — run: pnpm install')
    return
  }
  if (!existsSync(modulesYaml)) {
    fail('node_modules/.modules.yaml missing — install is incomplete (half-linked). Re-run: pnpm install')
    return
  }
  ok('pnpm install layout present (.modules.yaml + .pnpm)')
}

function checkRuntimeDepsDeclared(packages) {
  // Runtime deps that must not live only in devDependencies when imported from lib/
  const runtimeOnly = new Set(['schemastery', 'clsx', 'ssh2', 'cloudflared'])
  for (const { name, dir, pkg } of packages) {
    const entry = join(dir, 'lib', 'index.js')
    if (!existsSync(entry)) continue
    let source
    try { source = readFileSync(entry, 'utf8') } catch { continue }
    for (const dep of runtimeOnly) {
      const re = new RegExp(`from\\s+["']${dep}["']|import\\(\\s*["']${dep}["']`)
      if (!re.test(source)) continue
      const inDeps = Boolean(pkg.dependencies?.[dep])
      if (!inDeps) {
        fail(`${name}: lib/index.js imports "${dep}" but package.json.dependencies is missing it (devDependencies alone is not enough for dsh host load)`)
      }
    }
  }
}

function checkResolveFromHostEntries(packages) {
  const hostPkgs = hostEntryPackages(packages)
  // Only probe packages that are actually in the web-ui-all aggregate patch,
  // or all host entries if aggregate is unavailable.
  let watched = null
  const aggregatePatch = join(REPO_ROOT, 'packages', 'dsh-web-ui-all', 'cordis.patch.yml')
  if (existsSync(aggregatePatch)) {
    const text = readFileSync(aggregatePatch, 'utf8')
    watched = new Set(
      [...text.matchAll(/name:\s*['"](@linxin666\/[^'"]+)['"]/g)].map((m) => m[1]),
    )
  }
  const targets = watched
    ? hostPkgs.filter((p) => watched.has(p.name))
    : hostPkgs

  for (const { name, dir } of targets) {
    const entry = join(dir, 'lib', 'index.js')
    // Use createRequire(entry): it resolves from the real host entry path.
    // import.meta.resolve(spec, parentURL) is unreliable under some Node/eval
    // contexts and produced false ERR_MODULE_NOT_FOUND after a healthy install.
    const requireFromEntry = createRequire(entry)
    const probes = []
    const src = readFileSync(entry, 'utf8')
    for (const m of src.matchAll(/from\s+["'](@?[^"']+)["']/g)) {
      const spec = m[1]
      if (spec.startsWith('.') || spec.startsWith('node:')) continue
      // bare package name (strip subpath)
      const pkgName = spec.startsWith('@')
        ? spec.split('/').slice(0, 2).join('/')
        : spec.split('/')[0]
      if (pkgName === name) continue
      if (!probes.includes(pkgName)) probes.push(pkgName)
    }
    for (const spec of probes.slice(0, 12)) {
      try {
        requireFromEntry.resolve(spec)
      } catch (err) {
        fail(`${name}: cannot resolve "${spec}" from ${entry} (${err.code || err.message})`)
      }
    }
  }
  if (!failures.some((f) => f.includes('cannot resolve'))) {
    ok(`host entry imports resolvable for ${targets.length} aggregate plugin(s)`)
  }
}

function checkProfileLinks(packages) {
  const linkDir = join(homedir(), '.dsh', 'profiles', 'node_modules', '@linxin666')
  if (!existsSync(linkDir)) {
    fail(`profile link dir missing: ${linkDir} — run: node scripts/link-profile.mjs`)
    return
  }
  let missing = 0
  for (const { name } of packages) {
    const short = name.slice(FAMILY_SCOPE.length)
    const p = join(linkDir, short)
    if (!existsSync(p)) {
      fail(`profile missing link for ${name} — run: node scripts/link-profile.mjs`)
      missing++
    }
  }
  if (missing === 0) ok(`all ${packages.length} family packages linked under ~/.dsh/profiles/node_modules/@linxin666`)

  // Profile package resolution: dsh loader imports from ~/.dsh/profiles/web/
  const webPkg = join(homedir(), '.dsh', 'profiles', 'web', 'package.json')
  if (!existsSync(webPkg)) {
    warn('~/.dsh/profiles/web/package.json not found — skip profile resolve probe')
    return
  }
  const requireFromProfile = createRequire(webPkg)
  // Only check packages that appear in aggregate patch (host-loaded).
  const aggregatePatch = join(REPO_ROOT, 'packages', 'dsh-web-ui-all', 'cordis.patch.yml')
  if (!existsSync(aggregatePatch)) return
  const text = readFileSync(aggregatePatch, 'utf8')
  const names = [...text.matchAll(/name:\s*['"](@linxin666\/[^'"]+)['"]/g)].map((m) => m[1])
  for (const name of names) {
    try {
      requireFromProfile.resolve(name)
    } catch {
      fail(`profile cannot resolve ${name} from ~/.dsh/profiles/web — run: node scripts/link-profile.mjs`)
    }
  }
  if (failures.every((f) => !f.includes('profile cannot resolve'))) {
    ok(`profile can resolve ${names.length} aggregate plugin name(s)`)
  }
}

function checkPackageNodeModulesNotEmpty(packages) {
  // After a healthy pnpm install, packages with dependencies/devDependencies
  // should have a non-empty node_modules (or be able to resolve via parent).
  // Empty node_modules directories are a strong signal of half-linked install.
  let empty = 0
  for (const { name, dir, pkg } of packages) {
    const hasDeps = Boolean(
      (pkg.dependencies && Object.keys(pkg.dependencies).length)
      || (pkg.devDependencies && Object.keys(pkg.devDependencies).length),
    )
    if (!hasDeps) continue
    const nm = join(dir, 'node_modules')
    if (!existsSync(nm)) {
      // missing is ok if root hoists everything; empty dir is worse.
      continue
    }
    let count = 0
    try { count = readdirSync(nm).filter((n) => n !== '.bin').length } catch { count = 0 }
    if (count === 0) {
      empty++
      // Only fail once with a summary-style message later; collect count.
    }
  }
  if (empty > 0) {
    fail(`${empty} package node_modules/ dir(s) are empty — pnpm install is half-linked. Re-run: pnpm install`)
  } else {
    ok('no empty package-level node_modules directories detected')
  }
}

function main() {
  console.log(`[doctor] repo: ${REPO_ROOT}`)
  const packages = listFamilyPackages()
  if (!packages.length) {
    fail('no family packages found under packages/')
    process.exit(1)
  }
  ok(`found ${packages.length} family package(s)`)

  checkInstallLayout()
  checkPackageNodeModulesNotEmpty(packages)
  checkRuntimeDepsDeclared(packages)
  checkProfileLinks(packages)
  // Skip per-import probes when install layout is already known-broken — the
  // flood of ERR_MODULE_NOT_FOUND is noise on top of the root cause.
  if (!failures.some((f) => f.includes('install is incomplete') || f.includes('half-linked'))) {
    checkResolveFromHostEntries(packages)
  } else {
    warn('skip host-entry resolve probes until pnpm install is healthy')
  }

  console.log(`[doctor] ${failures.length} failure(s), ${warnings.length} warning(s)`)
  if (failures.length) {
    console.error('[doctor] fix with: pnpm run ensure-dev')
    process.exit(1)
  }
}

try {
  main()
} catch (err) {
  console.error('[doctor] crashed:', err)
  process.exit(1)
}
