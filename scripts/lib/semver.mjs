import { SkillError } from './errors.mjs'

const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/

export function parseVersion(input) {
  if (typeof input !== 'string') return null
  const match = input.trim().match(VERSION_RE)
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
    raw: input.trim(),
  }
}

export function isVersion(input) {
  return parseVersion(input) !== null
}

export function normalizeVersion(input) {
  const parsed = parseVersion(input)
  if (!parsed) return null
  const core = `${parsed.major}.${parsed.minor}.${parsed.patch}`
  return parsed.prerelease.length > 0 ? `${core}-${parsed.prerelease.join('.')}` : core
}

function compareIdentifier(a, b) {
  if (a === b) return 0
  const aNum = /^\d+$/.test(a)
  const bNum = /^\d+$/.test(b)
  if (aNum && bNum) return Number(a) - Number(b)
  if (aNum) return -1
  if (bNum) return 1
  return a < b ? -1 : 1
}

export function compareVersions(a, b) {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) throw new SkillError('INVALID_VERSION', `无法比较版本号：${a} / ${b}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] - right[key]
  }
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0
  if (left.prerelease.length === 0) return 1
  if (right.prerelease.length === 0) return -1
  const length = Math.max(left.prerelease.length, right.prerelease.length)
  for (let i = 0; i < length; i++) {
    if (left.prerelease[i] === undefined) return -1
    if (right.prerelease[i] === undefined) return 1
    const result = compareIdentifier(left.prerelease[i], right.prerelease[i])
    if (result !== 0) return result
  }
  return 0
}

export function maxVersion(...versions) {
  const valid = versions.filter((version) => version && isVersion(version))
  if (valid.length === 0) return null
  return valid.sort(compareVersions).at(-1)
}

export function bumpVersion(version, bump) {
  const parsed = parseVersion(version)
  if (!parsed) throw new SkillError('INVALID_VERSION', `不是有效版本号：${version}`)
  if (bump === 'major') return `${parsed.major + 1}.0.0`
  if (bump === 'minor') return `${parsed.major}.${parsed.minor + 1}.0`
  if (bump === 'patch') return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`
  throw new SkillError('INVALID_BUMP', `未知的 bump 类型：${bump}（只能是 patch / minor / major）`)
}

/**
 * Infer the semver bump from commit messages since the last release.
 * A conventional breaking marker wins; any `feat` makes it a minor; else patch.
 */
export function inferBump(commits = []) {
  let minor = false
  for (const commit of commits) {
    const subject = typeof commit === 'string' ? commit : String(commit?.subject ?? '')
    const body = typeof commit === 'string' ? '' : String(commit?.body ?? '')
    const breaking = /^[A-Za-z][\w-]*(\([^)]*\))?!:/.test(subject) || /BREAKING[ -]CHANGE/.test(body)
    if (breaking) return 'major'
    if (/^feat(\([^)]*\))?!?:/i.test(subject)) minor = true
  }
  return minor ? 'minor' : 'patch'
}
