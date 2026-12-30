import { SkillError } from './errors.mjs'
import { bumpVersion, compareVersions, inferBump, normalizeVersion, maxVersion } from './semver.mjs'

/**
 * Choose the version to publish.
 *
 * - explicit `--version` always wins;
 * - `--bump` bumps from the higher of package.json / npm latest;
 * - if package.json is already ahead of npm, that version is used as-is;
 * - otherwise infer from commits since the last v* tag (breaking -> major,
 *   feat -> minor, else patch).
 */
export function chooseTargetVersion({
  current,
  latestNpm = null,
  publishedVersions = [],
  versionArg = null,
  bumpArg = null,
  baselineTag = null,
  commits = [],
}) {
  const normalizedCurrent = normalizeVersion(current)
  if (!normalizedCurrent) throw new SkillError('INVALID_VERSION', `package.json 的 version 不是合法 semver：${current}`)
  const base = maxVersion(normalizedCurrent, latestNpm) ?? normalizedCurrent
  let target
  let reason
  let bump = null

  if (versionArg) {
    target = normalizeVersion(versionArg)
    if (!target) throw new SkillError('INVALID_VERSION', `--version 不是合法 semver：${versionArg}`)
    reason = `请求指定版本 ${target}`
  } else if (bumpArg) {
    if (!['patch', 'minor', 'major'].includes(bumpArg)) {
      throw new SkillError('INVALID_BUMP', `--bump 只能是 patch / minor / major：${bumpArg}`)
    }
    target = bumpVersion(base, bumpArg)
    bump = bumpArg
    reason = `显式 ${bumpArg} 升级（基线 ${base}）`
  } else if (latestNpm && compareVersions(normalizedCurrent, latestNpm) > 0) {
    target = normalizedCurrent
    reason = `package.json 的 ${normalizedCurrent} 已高于 npm 最新版 ${latestNpm}，直接使用`
  } else {
    if (!baselineTag) {
      throw new SkillError(
        'NO_BASELINE_TAG',
        '没有找到 v* 版本 tag 基线，无法自动推断版本。请指定版本号（例如 --version 0.2.0），或先为上一版本打 tag。',
      )
    }
    if (!Array.isArray(commits) || commits.length === 0) {
      throw new SkillError(
        'NO_NEW_COMMITS',
        `自 ${baselineTag} 以来没有新提交，没有可发布内容。请先提交改动，或显式指定版本号。`,
      )
    }
    bump = inferBump(commits)
    target = bumpVersion(base, bump)
    reason = `按 ${baselineTag} 以来的 ${commits.length} 个提交推断为 ${bump} 升级（基线 ${base}）`
  }

  if (latestNpm && compareVersions(target, latestNpm) <= 0) {
    throw new SkillError(
      'VERSION_NOT_GREATER',
      `目标版本 ${target} 没有高于 npm 已发布的最新版 ${latestNpm}。请指定更高的版本，或先提交改动。`,
    )
  }
  if (compareVersions(target, normalizedCurrent) < 0) {
    throw new SkillError(
      'VERSION_BEHIND',
      `目标版本 ${target} 低于 package.json 当前版本 ${normalizedCurrent}。请显式指定更高版本，或把 package.json 调到目标版本。`,
    )
  }
  if (publishedVersions.includes(target)) {
    throw new SkillError('VERSION_ALREADY_PUBLISHED', `npm 上已经存在 ${target}，请换一个版本号。`)
  }

  return { targetVersion: target, bump, reason, baseVersion: base }
}
