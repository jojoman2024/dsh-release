import { run, runOrThrow, sleep } from './proc.mjs'
import { SkillError } from './errors.mjs'

export function ghUser() {
  const result = run('gh', ['api', 'user', '--jq', '.login'])
  return result.ok ? result.stdout.trim() : null
}

export function ghRepoExists(owner, repo) {
  return run('gh', ['repo', 'view', `${owner}/${repo}`, '--json', 'name']).ok
}

export function ghRepoDefaultBranch(owner, repo) {
  const result = run('gh', ['repo', 'view', `${owner}/${repo}`, '--json', 'defaultBranchRef'])
  if (!result.ok) return null
  try {
    return JSON.parse(result.stdout).defaultBranchRef?.name ?? null
  } catch {
    return null
  }
}

export function ghCreateRepo({ owner, repo, visibility = 'public', cwd, description = '' }) {
  const args = ['repo', 'create', `${owner}/${repo}`, `--${visibility}`, '--source=.', '--remote=origin', '--push']
  const cleanDescription = String(description ?? '').replace(/\s+/g, ' ').trim().slice(0, 350)
  if (cleanDescription) args.push('--description', cleanDescription)
  return runOrThrow('gh', args, { cwd })
}

export function ghReleaseView(owner, repo, tag) {
  const result = run('gh', [
    'release', 'view', tag,
    '--repo', `${owner}/${repo}`,
    '--json', 'tagName,name,isDraft,isPrerelease,url,publishedAt,body',
  ])
  if (!result.ok) return null
  try {
    return JSON.parse(result.stdout)
  } catch {
    return null
  }
}

export function ghCreateRelease({ owner, repo, tag, target, title, notesFile }) {
  const args = [
    'release', 'create', tag,
    '--repo', `${owner}/${repo}`,
    '--title', title,
    ...(target ? ['--target', target] : []),
  ]
  if (notesFile) args.push('--notes-file', notesFile)
  else args.push('--notes', '')
  const result = runOrThrow('gh', args)
  return { url: result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '' }
}

export function ghListReleaseRuns(owner, repo, workflowFile) {
  const result = run('gh', [
    'run', 'list',
    '--repo', `${owner}/${repo}`,
    '--workflow', workflowFile,
    '--event', 'release',
    '--limit', '20',
    '--json', 'databaseId,headBranch,displayTitle,status,conclusion,url,workflowName,createdAt',
  ])
  if (!result.ok) return []
  try {
    const parsed = JSON.parse(result.stdout)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function ghRunView(owner, repo, runId) {
  const result = run('gh', [
    'run', 'view', String(runId),
    '--repo', `${owner}/${repo}`,
    '--json', 'status,conclusion,url,workflowName,headBranch,displayTitle',
  ])
  if (!result.ok) return null
  try {
    return JSON.parse(result.stdout)
  } catch {
    return null
  }
}

/** Resolve a tag (or any ref) to its commit sha through the GitHub API. */
export function ghTagCommit(owner, repo, tag) {
  const result = run('gh', ['api', `repos/${owner}/${repo}/commits/${encodeURIComponent(tag)}`, '--jq', '.sha'])
  return result.ok ? result.stdout.trim() : null
}

export async function ghFindReleaseRun({ owner, repo, workflowFile, tag, timeoutMs = 90_000, intervalMs = 4000, onTick }) {
  const deadline = Date.now() + timeoutMs
  let lastTicks = 0
  while (Date.now() <= deadline) {
    const runs = ghListReleaseRuns(owner, repo, workflowFile)
    const matched = runs.find((run) => run.headBranch === tag || run.displayTitle === tag)
    if (matched) return matched
    if (onTick && Date.now() - lastTicks >= intervalMs) {
      lastTicks = Date.now()
      onTick({ phase: 'waiting-run', workflowFile, tag })
    }
    await sleep(intervalMs)
  }
  throw new SkillError(
    'RUN_NOT_FOUND',
    `没有等到 tag ${tag} 对应的 Actions 运行。请确认 ${workflowFile} 在默认分支上、Release 不是 draft，然后查看：https://github.com/${owner}/${repo}/actions`,
  )
}

export async function ghWatchRun({ owner, repo, runId, timeoutMs = 15 * 60_000, intervalMs = 5000, onTick }) {
  const deadline = Date.now() + timeoutMs
  let lastStatus = null
  while (Date.now() <= deadline) {
    const info = ghRunView(owner, repo, runId)
    if (info && info.status !== lastStatus) {
      lastStatus = info.status
      if (onTick) onTick({ phase: 'run-status', runId, ...info })
    }
    if (info && info.status === 'completed') {
      if (info.conclusion !== 'success') {
        throw new SkillError(
          'WORKFLOW_FAILED',
          `Actions 运行未成功（${info.conclusion ?? 'unknown'}）：${info.url ?? ''}`,
          { runId, url: info.url, conclusion: info.conclusion },
        )
      }
      return info
    }
    await sleep(intervalMs)
  }
  throw new SkillError('RUN_TIMEOUT', `等待 Actions 运行超时（run ${runId}）：https://github.com/${owner}/${repo}/actions/runs/${runId}`)
}
