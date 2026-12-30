function clip(text, max = 180) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

function classify(commit) {
  const subject = String(commit.subject ?? '')
  const body = String(commit.body ?? '')
  if (/^Merge /i.test(subject) || /^chore\(release\):/i.test(subject)) return null
  if (/^[A-Za-z][\w-]*(\([^)]*\))?!:/.test(subject) || /BREAKING[ -]CHANGE/.test(body)) {
    return 'breaking'
  }
  if (/^feat(\([^)]*\))?!?:/i.test(subject)) return 'feature'
  if (/^fix(\([^)]*\))?!?:/i.test(subject)) return 'fix'
  return 'other'
}

/**
 * Build GitHub Release notes from commits since the previous tag.
 * User-provided notes always win. No empty body is produced.
 */
export function generateReleaseNotes({ commits = [], version, previousTag = null, repo = null, userNotes = '' }) {
  const custom = String(userNotes ?? '').trim()
  if (custom) return custom

  const groups = { breaking: [], feature: [], fix: [], other: [] }
  for (const commit of commits) {
    const kind = classify(commit)
    if (!kind) continue
    const hash = commit.shortHash ? ` (${commit.shortHash})` : ''
    groups[kind].push(`- ${clip(commit.subject)}${hash}`)
  }

  const lines = [`## 变更`, '']
  const headings = [
    ['breaking', '破坏性变更'],
    ['feature', '新功能'],
    ['fix', '修复'],
    ['other', '其他'],
  ]
  let total = 0
  for (const [key, title] of headings) {
    const items = groups[key]
    if (items.length === 0) continue
    const shown = items.slice(0, 40)
    total += shown.length
    lines.push(`### ${title}`, ...shown, '')
    if (items.length > shown.length) {
      lines.push(`- …… 还有 ${items.length - shown.length} 条提交`, '')
    }
  }
  if (lines.length === 2) {
    lines.push('- 本次发布包含版本更新。', '')
  }
  if (repo) {
    if (previousTag) {
      lines.push(`**完整变更**：https://github.com/${repo}/compare/${previousTag}...v${version}`)
    } else {
      lines.push(`**仓库**：https://github.com/${repo}`)
    }
  }
  return lines.join('\n').trim()
}
