/**
 * Privacy gate: local user paths, tokens, private keys, tunnel/relay URLs and
 * session ids must not end up in a public repo or npm tarball.
 *
 * The scanner checks tracked files (current tree) and, for the history view,
 * the trees of recent commits. Matches are masked before being returned.
 */
import fs from 'node:fs'
import path from 'node:path'
import { run } from './proc.mjs'
import { SkillError } from './errors.mjs'

const MAX_BYTES = 2_000_000

export const PRIVACY_RULES = [
  {
    id: 'windows-user-path',
    regex: /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`<>]+/g,
    mask: (value) => value.replace(/Users[\\/]+[^\\/\s"'`<>]+/, 'Users/<user>'),
  },
  {
    id: 'posix-home-path',
    regex: /\/(?:Users|home)\/[^/\s"'`<>]+/g,
    mask: (value) => value.replace(/\/(Users|home)\/[^/\s"'`<>]+/, '/$1/<user>'),
  },
  { id: 'npm-token', regex: /\bnpm_[A-Za-z0-9]{20,}\b/g, mask: () => 'npm_***' },
  { id: 'github-token', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, mask: () => '***' },
  { id: 'api-key', regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g, mask: () => 'sk-***' },
  {
    id: 'private-key',
    // Split the literal so this scanner file does not match its own rule.
    regex: new RegExp('-----BEGIN (?:RSA |EC |OPENSSH |DSA )?' + 'PRIVATE KEY-----', 'g'),
    mask: () => '-----BEGIN ' + 'PRIVATE KEY-----',
  },
  {
    id: 'tunnel-url',
    regex: /https?:\/\/[A-Za-z0-9.-]+\.(?:vicp\.fun|ngrok\.io|ngrok-free\.app|trycloudflare\.com|loca\.lt)(?::\d+)?[^\s"'`)]*/gi,
    mask: () => '<tunnel-url>',
  },
  { id: 'session-id', regex: /\bsession-[0-9a-f]{8,}\b/g, mask: () => 'session-***' },
  { id: 'token-env', regex: /\b(?:NPM_TOKEN|NODE_AUTH_TOKEN|GH_TOKEN|GITHUB_TOKEN)\s*=\s*\S+/g, mask: (value) => value.replace(/=\s*\S+/, '=***') },
]

const HISTORY_PATTERNS = [
  'C:[\\\\/]+Users[\\\\/]+',
  '/(Users|home)/[^/[:space:]]+',
  'npm_[A-Za-z0-9]{20,}',
  'gh[pousr]_[A-Za-z0-9]{20,}',
  'github_pat_[A-Za-z0-9_]{20,}',
  'sk-[A-Za-z0-9_-]{20,}',
  'BEGIN [A-Z ]*PRIVATE KEY',
  'vicp\\.fun',
  'ngrok',
  'trycloudflare\\.com',
  'session-[0-9a-f]{8}',
]

export function maskPrivacyText(text) {
  let output = String(text ?? '')
  for (const rule of PRIVACY_RULES) {
    rule.regex.lastIndex = 0
    output = output.replace(rule.regex, rule.mask)
  }
  return output
}

/** Scan a text block line by line; returns masked samples only. */
export function scanText(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const matches = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (!line) continue
    const sample = maskPrivacyText(line).replace(/\s+/g, ' ').trim().slice(0, 180)
    for (const rule of PRIVACY_RULES) {
      rule.regex.lastIndex = 0
      if (rule.regex.test(line)) matches.push({ file: null, line: index + 1, rule: rule.id, sample })
    }
  }
  return matches
}

/** Scan all tracked text files in the working tree. */
export function scanTrackedFiles(repoRoot) {
  // Include untracked-but-not-ignored files: bootstrap's initial commit and a
  // dirty worktree would publish them too, so they must pass the same gate.
  const listed = run('git', ['ls-files', '-z'], { cwd: repoRoot })
  let files
  if (listed.ok) {
    const others = run('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: repoRoot })
    files = [...new Set([...listed.stdout.split('\0'), ...(others.ok ? others.stdout.split('\0') : [])].filter(Boolean))]
  } else {
    files = walkWorktree(repoRoot)
  }
  files = files.filter((relative) => !relative.split('/').some((part) => SKIP_DIRS.has(part)))
  const matches = []
  let scanned = 0
  for (const relative of files) {
    let buffer
    try {
      buffer = fs.readFileSync(path.join(repoRoot, relative))
    } catch {
      continue
    }
    if (buffer.length > MAX_BYTES || buffer.includes(0)) continue
    const text = buffer.toString('utf8')
    if (!text) continue
    scanned++
    for (const match of scanText(text)) {
      matches.push({ ...match, file: relative })
      if (matches.length >= 200) return { supported: true, files: scanned, matches, truncated: true }
    }
  }
  return { supported: true, files: scanned, matches }
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.dsh'])

function walkWorktree(root) {
  const files = []
  const visit = (relativeDir) => {
    let entries
    try {
      entries = fs.readdirSync(path.join(root, relativeDir), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(relative)
      } else if (entry.isFile()) {
        files.push(relative)
      }
    }
  }
  visit('')
  return files
}

/** Scan the trees of recent commits for the same sensitive patterns. */
export function scanHistory(repoRoot, { maxCommits = 100 } = {}) {
  const revsResult = run('git', ['rev-list', '--all', '--max-count', String(maxCommits)], { cwd: repoRoot })
  if (!revsResult.ok) return { scannedCommits: 0, hits: [] }
  const revs = revsResult.stdout.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
  const args = ['grep', '-I', '-n', '-E']
  for (const pattern of HISTORY_PATTERNS) args.push('-e', pattern)
  const hits = []
  for (const rev of revs) {
    const result = run('git', [...args, rev], { cwd: repoRoot })
    if (!result.ok) continue
    for (const line of result.stdout.split(/\r?\n/)) {
      if (!line.startsWith(`${rev}:`)) continue
      const rest = line.slice(rev.length + 1)
      const match = rest.match(/^(.+?):(\d+):(.*)$/)
      if (!match) continue
      const [, file, lineNumber, text] = match
      // Broad grep patterns only find candidates; apply the same masked rules
      // as the current-tree scan so documentation examples (e.g. `C:\Users\<name>`)
      // and split test fixtures are not false positives.
      const lineMatches = scanText(text)
      if (lineMatches.length === 0) continue
      hits.push({
        commit: rev.slice(0, 7),
        file,
        line: Number(lineNumber),
        rules: [...new Set(lineMatches.map((item) => item.rule))],
        sample: maskPrivacyText(text).trim().slice(0, 160),
      })
      if (hits.length >= 100) return { scannedCommits: revs.length, hits, truncated: true }
    }
  }
  return { scannedCommits: revs.length, hits }
}

export function privacyScan(repoRoot, { history = true } = {}) {
  const current = scanTrackedFiles(repoRoot)
  const historyResult = history ? scanHistory(repoRoot) : { scannedCommits: 0, hits: [] }
  return {
    current: current.matches,
    history: historyResult,
    ok: current.matches.length === 0,
  }
}

/** Throw PRIVACY_FOUND if tracked files currently contain sensitive patterns. */
export function assertNoPrivacy(repoRoot) {
  const result = scanTrackedFiles(repoRoot)
  if (result.matches.length > 0) {
    const shown = result.matches.slice(0, 20)
    const lines = shown.map((match) => `${match.file}:${match.line} [${match.rule}] ${match.sample}`).join('\n')
    throw new SkillError(
      'PRIVACY_FOUND',
      `检测到 ${result.matches.length} 处隐私/敏感信息，已拒绝发布；请先清理后再试：\n${lines}`,
      { matches: result.matches },
    )
  }
  return result
}

/** Throw PRIVACY_HISTORY if recent commit trees still contain sensitive patterns. */
export function assertNoHistoryPrivacy(repoRoot, { allow = false } = {}) {
  const history = scanHistory(repoRoot)
  if (history.hits.length > 0 && !allow) {
    const shown = history.hits.slice(0, 20)
    const lines = shown.map((hit) => `${hit.commit} ${hit.file}:${hit.line} ${hit.sample}`).join('\n')
    throw new SkillError(
      'PRIVACY_HISTORY',
      `Git 历史中仍有 ${history.hits.length} 处敏感信息（当前文件干净也可能已进入公开历史）。请先重写历史，或明确加 --allow-history-privacy：\n${lines}`,
      { history },
    )
  }
  return history
}
