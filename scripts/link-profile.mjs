#!/usr/bin/env node
/**
 * Link every dsh-web-ui family plugin into the dsh profile's global
 * @linxin666 namespace (~/.dsh/profiles/node_modules/@linxin666).
 *
 * The dsh loader resolves plugin rows (cordis.patch.yml `name:` entries) by
 * Node package resolution from the profile directory, which walks up through
 * ~/.dsh/profiles/node_modules — the layer where the official dsh packages
 * live. Plugins installed through `dsh plugin add` land in the profile's own
 * node_modules and resolve fine; the family links here make the same
 * resolution work for the aggregate bundles (web-ui-all / dsh-skins) whose
 * children are transitively resolved, and repair links left over from older
 * manual setups.
 *
 * Idempotent and safe to rerun: stale links pointing elsewhere are replaced,
 * new packages are added, unrelated entries are left untouched. Real files or
 * directories at a link path are never removed — they are reported and
 * skipped.
 *
 * Usage:
 *   node scripts/link-profile.mjs            # link/refresh the family
 *   node scripts/link-profile.mjs --dry-run  # report without changing
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve as resolvePath } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { platform } from 'node:process'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolvePath(SCRIPT_DIR, '..')

/**
 * Pure decision logic for one link path: what should the caller do with the
 * entry currently sitting at the link path? No filesystem access, so it can
 * be unit-tested directly (see scripts/link-profile.test.mjs).
 *
 * @param {'missing'|'symlink'|'file'|'dir'} existing kind of entry at the link path
 * @param {string} target desired relative symlink target
 * @param {string|null} currentTarget current readlink() value, or null when
 *   the entry is not a symlink (or its link target could not be read)
 * @returns {'create'|'keep'|'replace'|'skip-report'}
 */
export function decideLinkAction(existing, target, currentTarget) {
  if (existing === 'missing') return 'create'
  if (existing === 'symlink') {
    return currentTarget === target ? 'keep' : 'replace'
  }
  // Real file or directory: never unlink it, just report and leave it alone.
  return 'skip-report'
}

function report(msg) {
  console.log(`[link-profile] ${msg}`)
}

/**
 * Create a directory link that works on Windows without Developer Mode.
 * - win32: prefer absolute junction (no admin required for dirs)
 * - others: relative symlink (matches official profile layout)
 */
export function createPackageLink(linkPath, packageDir) {
  const absTarget = resolvePath(packageDir)
  if (platform === 'win32') {
    symlinkSync(absTarget, linkPath, 'junction')
    return absTarget
  }
  const relTarget = relative(dirname(linkPath), absTarget) || '.'
  symlinkSync(relTarget, linkPath)
  return relTarget
}

/** Normalize a readlink() value for comparison across relative/absolute forms. */
export function normalizeLinkTarget(linkPath, target) {
  if (!target) return null
  return resolvePath(isAbsolute(target) ? target : join(dirname(linkPath), target))
}

/** Family packages publish under this scope; everything else under packages/ is not ours to link. */
const FAMILY_SCOPE = '@linxin666/'

/** Every family package: packages/* and packages/skins/* that has a package.json with a name. */
function familyPackages() {
  const found = []
  const roots = [
    join(REPO_ROOT, 'packages'),
    join(REPO_ROOT, 'packages', 'skins'),
  ]
  for (const root of roots) {
    if (!existsSync(root)) continue
    for (const entry of readdirSync(root).sort()) {
      const pkgJson = join(root, entry, 'package.json')
      if (!existsSync(pkgJson)) continue
      let name
      try { name = JSON.parse(readFileSync(pkgJson, 'utf8')).name } catch { continue }
      if (name && name.startsWith(FAMILY_SCOPE)) {
        found.push({ name: name.slice(FAMILY_SCOPE.length), dir: join(root, entry) })
      }
    }
  }
  return found
}

function main() {
  const DRY = process.argv.includes('--dry-run')

  const HOME = process.env.HOME || homedir()
  if (!HOME) {
    report('cannot determine home directory (HOME is unset and os.homedir() is empty)')
    process.exit(1)
  }
  const PROFILES_NM = join(HOME, '.dsh', 'profiles', 'node_modules')
  const LINK_DIR = join(PROFILES_NM, FAMILY_SCOPE)

  const packages = familyPackages()
  report(`found ${packages.length} family package(s) under packages/`)
  if (DRY) report('--dry-run: no changes will be made')

  if (!existsSync(LINK_DIR)) {
    if (DRY) {
      report(`would create link dir: ${LINK_DIR}`)
      process.exit(0)
    }
    mkdirSync(LINK_DIR, { recursive: true })
    report(`created link dir: ${LINK_DIR}`)
  }

  let changed = 0
  for (const { name, dir } of packages) {
    const linkPath = join(LINK_DIR, name)
    const desiredAbs = resolvePath(dir)
    // Display target: absolute on Windows (junction), relative elsewhere.
    const displayTarget = platform === 'win32' ? desiredAbs : (relative(LINK_DIR, dir) || '.')
    let existing = 'missing'
    try {
      const st = lstatSync(linkPath)
      // Windows junctions report as directories with isSymbolicLink() === true
      // on modern Node, but also tolerate ReparsePoint-only entries.
      existing = st.isSymbolicLink() ? 'symlink' : st.isDirectory() ? 'dir' : 'file'
    } catch {}
    let current = null
    let currentAbs = null
    if (existing === 'symlink') {
      try { current = readlinkSync(linkPath) } catch {}
      currentAbs = normalizeLinkTarget(linkPath, current)
    } else if (existing === 'dir') {
      // A junction may appear as a plain directory depending on Node/fs flags.
      try {
        current = readlinkSync(linkPath)
        currentAbs = normalizeLinkTarget(linkPath, current)
        if (currentAbs) existing = 'symlink'
      } catch {}
    }
    // Compare by absolute path so relative symlink vs absolute junction both "keep".
    const action = decideLinkAction(
      existing,
      desiredAbs,
      currentAbs,
    )
    if (action === 'keep') continue // already correct
    if (action === 'skip-report') {
      if (DRY) {
        report(`would skip ${name} (not a symlink)`)
      } else {
        report(`skipped (not a symlink, untouched): ${linkPath}`)
      }
      continue
    }
    if (action === 'create') {
      if (DRY) { report(`would link ${name} -> ${displayTarget}`); changed++; continue }
      const made = createPackageLink(linkPath, dir)
      report(`linked ${name} -> ${made}`)
    } else {
      if (DRY) { report(`would replace ${name} -> ${current ?? '(broken)'}`); changed++; continue }
      unlinkSync(linkPath)
      const made = createPackageLink(linkPath, dir)
      report(`replaced ${name} -> ${made} (was ${current ?? '(broken)'})`)
    }
    changed++
  }

  // Report stale family links (pointing outside this repo) so the user can
  // clean them by hand if needed.
  const stale = []
  for (const entry of readdirSync(LINK_DIR)) {
    const linkPath = join(LINK_DIR, entry)
    let target
    try { target = readlinkSync(linkPath) } catch { continue }
    const abs = normalizeLinkTarget(linkPath, target) ?? resolvePath(LINK_DIR, target)
    const known = packages.some((p) => p.name === entry)
    if (known) continue
    if (abs.startsWith(REPO_ROOT)) continue
    stale.push({ entry, target })
  }
  if (stale.length) {
    for (const s of stale) report(`stale (untouched): ${s.entry} -> ${s.target}`)
  }

  report(changed === 0 ? 'nothing to do' : `${changed} link(s) ${DRY ? 'would be ' : ''}updated`)
}

// Run only when invoked as the entry script, so the module can be imported
// (e.g. by the unit tests) without touching the real profile.
if (resolvePath(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main()
}
