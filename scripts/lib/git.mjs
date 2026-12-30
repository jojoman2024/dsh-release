import { run } from './proc.mjs'
import { parseVersion, compareVersions } from './semver.mjs'

export function parseGitHubRemote(url) {
  if (!url) return null
  const value = String(url).trim()
  let match = value.match(/^https?:\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/)
  if (!match) match = value.match(/^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/)
  if (!match) return null
  const owner = match[1]
  const repo = match[2].replace(/\.git$/, '')
  return {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    httpsUrl: `https://github.com/${owner}/${repo}`,
    gitUrl: `https://github.com/${owner}/${repo}.git`,
  }
}

export function findGitRoot(start) {
  const result = run('git', ['rev-parse', '--show-toplevel'], { cwd: start })
  return result.ok ? result.stdout.trim() : null
}

export function gitState(repo) {
  const inside = run('git', ['rev-parse', '--is-inside-work-tree'], { cwd: repo })
  if (!inside.ok) {
    return {
      isRepo: false,
      branch: null,
      head: null,
      hasCommits: false,
      clean: false,
      changedFiles: [],
      remoteUrl: null,
      remote: null,
    }
  }
  const branch = run('git', ['branch', '--show-current'], { cwd: repo })
  const head = run('git', ['rev-parse', 'HEAD'], { cwd: repo })
  const status = run('git', ['status', '--porcelain'], { cwd: repo })
  const remote = run('git', ['remote', 'get-url', 'origin'], { cwd: repo })
  const changedFiles = status.ok ? status.stdout.split(/\r?\n/).filter(Boolean) : []
  const remoteUrl = remote.ok ? remote.stdout.trim() : null
  return {
    isRepo: true,
    branch: branch.ok ? branch.stdout.trim() : '',
    head: head.ok ? head.stdout.trim() : null,
    hasCommits: head.ok,
    clean: status.ok && changedFiles.length === 0,
    changedFiles,
    remoteUrl,
    remote: parseGitHubRemote(remoteUrl),
  }
}

export function gitTags(repo) {
  const result = run('git', ['tag', '--list'], { cwd: repo })
  return result.ok ? result.stdout.split(/\r?\n/).map((tag) => tag.trim()).filter(Boolean) : []
}

export function tagExists(repo, tag) {
  return Boolean(tag) && run('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { cwd: repo }).ok
}

/** Latest semver tag (vX.Y.Z) that is an ancestor of HEAD. */
export function findBaselineTag(repo) {
  const tags = run('git', ['tag', '--list', 'v*', '--sort=-v:refname'], { cwd: repo })
  if (!tags.ok) return null
  const candidates = tags.stdout
    .split(/\r?\n/)
    .map((tag) => tag.trim())
    .filter((tag) => parseVersion(tag))
  for (const tag of candidates) {
    if (run('git', ['merge-base', '--is-ancestor', tag, 'HEAD'], { cwd: repo }).ok) return tag
  }
  return null
}

export function highestTag(repo) {
  const tags = gitTags(repo)
    .filter((tag) => parseVersion(tag))
    .sort(compareVersions)
  return tags.at(-1) ?? null
}

function parseLog(stdout) {
  const records = stdout.split('\x1e').map((record) => record.trim()).filter(Boolean)
  const commits = []
  for (const record of records) {
    const fields = record.split('\x1f')
    if (fields.length < 3) continue
    commits.push({
      hash: fields[0],
      shortHash: fields[1],
      subject: fields[2].trim(),
      body: fields[3]?.trim() ?? '',
    })
  }
  return commits
}

/** Commits since the tag (exclusive), or the latest 100 commits when no tag is given. */
export function commitsSince(repo, sinceRef = null) {
  const args = ['log', ...(sinceRef ? [`${sinceRef}..HEAD`] : ['-n', '100']), '--format=%H%x1f%h%x1f%s%x1f%b%x1e']
  const result = run('git', args, { cwd: repo })
  return result.ok ? parseLog(result.stdout) : []
}

export function currentBranch(repo) {
  const result = run('git', ['branch', '--show-current'], { cwd: repo })
  return result.ok ? result.stdout.trim() : ''
}

export function gitUser(repo) {
  const name = run('git', ['config', 'user.name'], { cwd: repo })
  const email = run('git', ['config', 'user.email'], { cwd: repo })
  return {
    name: name.ok ? name.stdout.trim() : '',
    email: email.ok ? email.stdout.trim() : '',
  }
}

export function resolveCommit(repo, ref) {
  const result = run('git', ['rev-parse', `${ref}^{commit}`], { cwd: repo })
  return result.ok ? result.stdout.trim() : null
}
