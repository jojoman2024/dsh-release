import { run } from './proc.mjs'
import { SkillError } from './errors.mjs'

/**
 * npm 10 prints `npm pack --json` as an array; npm 11/12 prints an object keyed
 * by package name. Normalize both to the single pack result.
 */
export function normalizePackResult(raw) {
  const parsed = JSON.parse(raw)
  const entry = Array.isArray(parsed) ? parsed[0] : parsed?.[Object.keys(parsed ?? {})[0]]
  if (!entry || !Array.isArray(entry.files)) {
    throw new SkillError('PACK_OUTPUT_INVALID', 'npm pack --json 输出格式无法识别')
  }
  return entry
}

export function packDryRun(cwd) {
  const result = run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd })
  if (!result.ok) {
    throw new SkillError('PACK_FAILED', `npm pack --dry-run 失败：${(result.stderr || result.stdout).trim().slice(0, 1200)}`)
  }
  return normalizePackResult(result.stdout)
}

export function packEntryMap(entry) {
  return new Map((entry.files ?? []).map((file) => [file.path, file]))
}

function normalizeTarget(value) {
  if (typeof value !== 'string') return null
  let target = value.trim()
  if (!target || target.startsWith('node:')) return null
  target = target.replace(/^\.\//, '')
  if (!target || target === 'package.json') return null
  if (target.includes('*')) return null
  return target
}

function collectExportTargets(exportsField, out) {
  if (typeof exportsField === 'string') {
    const target = normalizeTarget(exportsField)
    if (target) out.add(target)
    return
  }
  if (Array.isArray(exportsField)) {
    for (const item of exportsField) collectExportTargets(item, out)
    return
  }
  if (exportsField && typeof exportsField === 'object') {
    for (const value of Object.values(exportsField)) collectExportTargets(value, out)
  }
}

/** Paths declared as runtime entrypoints that must survive npm packing. */
export function runtimeTargets(pkg) {
  const targets = new Set()
  for (const key of ['main', 'module']) {
    const target = normalizeTarget(pkg?.[key])
    if (target) targets.add(target)
  }
  collectExportTargets(pkg?.exports, targets)
  if (typeof pkg?.bin === 'string') {
    const target = normalizeTarget(pkg.bin)
    if (target) targets.add(target)
  } else if (pkg?.bin && typeof pkg.bin === 'object') {
    for (const value of Object.values(pkg.bin)) {
      const target = normalizeTarget(value)
      if (target) targets.add(target)
    }
  }
  const patch = normalizeTarget(pkg?.dsh?.bundle?.patch)
  if (patch) targets.add(patch)
  return [...targets].sort()
}

export function checkPack(repo, pkg) {
  const entry = packDryRun(repo)
  const entries = packEntryMap(entry)
  const targets = runtimeTargets(pkg)
  const missing = targets.filter((target) => !entries.has(target))
  const hasReadme = entries.has('README.md')
  const hasLicense = entries.has('LICENSE') || entries.has('LICENSE.md')
  return {
    ok: missing.length === 0,
    entry,
    entries,
    targets,
    missing,
    hasReadme,
    hasLicense,
  }
}
