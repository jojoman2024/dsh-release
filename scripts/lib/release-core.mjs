import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SkillError } from './errors.mjs'
import { run, runOrThrow, retryAsync } from './proc.mjs'
import { gitState, findBaselineTag, commitsSince, tagExists } from './git.mjs'
import { readPackage, updateVersionFiles } from './package.mjs'
import { resolveWorkflow } from './workflow.mjs'
import { getLatestVersion } from './npm-registry.mjs'
import { chooseTargetVersion } from './version-plan.mjs'
import { generateReleaseNotes } from './notes.mjs'
import { ghCreateRelease, ghFindReleaseRun, ghWatchRun } from './github.mjs'
import { waitForNpmVersion } from './npm-registry.mjs'
import { verifyRelease } from './verify.mjs'

/** Build a release plan from the current repo, package.json and npm registry doc. */
export function buildReleasePlan({ repoRoot, pkg, doc, versionArg = null, bumpArg = null, notesArg = '' }) {
  const publishedVersions = Object.keys(doc?.versions ?? {})
  const latestNpm = getLatestVersion(doc)
  const baselineTag = findBaselineTag(repoRoot)
  const commits = commitsSince(repoRoot, baselineTag)
  const { targetVersion, bump, reason } = chooseTargetVersion({
    current: pkg.version,
    latestNpm,
    publishedVersions,
    versionArg,
    bumpArg,
    baselineTag,
    commits,
  })
  const git = gitState(repoRoot)
  const remote = git.remote
  const repoSlug = remote ? `${remote.owner}/${remote.repo}` : null
  const notes = generateReleaseNotes({
    commits,
    version: targetVersion,
    previousTag: baselineTag,
    repo: repoSlug,
    userNotes: notesArg,
  })
  return {
    packageName: pkg.name,
    currentVersion: pkg.version,
    targetVersion,
    latestNpm,
    publishedVersions,
    baselineTag,
    previousTag: baselineTag,
    commits,
    bump,
    reason,
    notes,
    repoSlug,
  }
}

function gitCommit(repoRoot, message, files) {
  runOrThrow('git', ['add', ...files], { cwd: repoRoot })
  const diff = run('git', ['diff', '--cached', '--quiet'], { cwd: repoRoot })
  if (diff.ok) throw new SkillError('NO_CHANGES', '版本更新后没有可提交的改动')
  runOrThrow('git', ['commit', '-m', message], { cwd: repoRoot })
  return runOrThrow('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).stdout.trim()
}

async function pushWithRetry(repoRoot, branch, say) {
  return retryAsync(
    () => {
      const result = run('git', ['push', '-u', 'origin', branch], { cwd: repoRoot })
      if (!result.ok) {
        throw new SkillError(
          'GIT_PUSH_FAILED',
          `git push 失败（exit ${result.status}）：${(result.stderr || result.stdout).trim().slice(0, 800)}`,
        )
      }
      return result
    },
    {
      attempts: 3,
      delayMs: 4000,
      onRetry: (attempt, error) => say(`git push 失败，重试第 ${attempt + 1} 次：${error.message.split('\n')[0]}`),
    },
  )
}

/**
 * Execute a planned release: bump version, commit/push, publish a GitHub
 * Release, wait for the publish workflow, wait for npm, then verify.
 */
export async function performRelease({ repoRoot, plan, dryRun = false, skipTests = false, say = () => {} }) {
  const git = gitState(repoRoot)
  const pkg = readPackage(repoRoot)
  if (!git.isRepo) throw new SkillError('NOT_GIT_REPO', `${repoRoot} 不是 Git 仓库`)
  if (!git.branch) throw new SkillError('DETACHED_HEAD', '当前是 detached HEAD；请先切到要发布的分支')
  if (!git.remote) throw new SkillError('NO_GITHUB_REMOTE', '没有可用的 GitHub origin remote；请先按 bootstrap 协议配置')
  if (!git.clean) {
    throw new SkillError(
      'DIRTY_TREE',
      `工作区有未提交改动，先提交或暂存后再发版：\n${git.changedFiles.slice(0, 20).join('\n')}`,
      { changedFiles: git.changedFiles },
    )
  }
  if (pkg.version !== plan.currentVersion) {
    throw new SkillError('PLAN_STALE', `package.json 版本已从 ${plan.currentVersion} 变成 ${pkg.version}；请重新运行发版`)
  }
  if (String(pkg.name) !== String(plan.packageName)) {
    throw new SkillError('PLAN_STALE', `package.json 包名已变（${pkg.name}）；请重新运行发版`)
  }

  const workflow = resolveWorkflow(repoRoot)
  const workflowFile = workflow.preferred?.file
  if (!workflowFile) {
    throw new SkillError(
      'WORKFLOW_MISSING',
      '没有找到包含 release trigger 与 npm publish 的 workflow；请先按 bootstrap 协议配置发布 workflow。',
    )
  }
  if (!workflow.preferred.hasIdToken) {
    throw new SkillError('WORKFLOW_NO_OIDC', `${workflowFile} 没有 id-token: write，无法用 OIDC 发布；请先按 bootstrap 协议修正 workflow。`)
  }

  const summary = {
    ok: true,
    dryRun,
    packageName: pkg.name,
    fromVersion: plan.currentVersion,
    toVersion: plan.targetVersion,
    reason: plan.reason,
    previousTag: plan.previousTag,
    commit: null,
    releaseUrl: null,
    actionsUrl: null,
    npmUrl: `https://www.npmjs.com/package/${pkg.name}/v/${plan.targetVersion}`,
    workflowFile,
    verification: null,
  }

  if (dryRun) {
    return { ...summary, notes: plan.notes }
  }

  if (!skipTests && run('node', ['-e', "const s=require('./package.json').scripts||{}; process.exit(s.test ? 0 : 1)"], { cwd: repoRoot }).ok) {
    say('运行 npm test…')
    runOrThrow('npm', ['test'], { cwd: repoRoot })
  }

  const changed = updateVersionFiles(repoRoot, plan.targetVersion)
  const status = run('git', ['status', '--porcelain'], { cwd: repoRoot })
  let commit = run('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).stdout.trim()
  if (status.ok && status.stdout.trim()) {
    commit = gitCommit(repoRoot, `chore(release): v${plan.targetVersion}`, changed)
    say(`已提交 chore(release): v${plan.targetVersion}（${commit.slice(0, 7)}），推送 ${git.branch}…`)
    await pushWithRetry(repoRoot, git.branch, say)
  } else {
    say(`package.json 已经是目标版本 ${plan.targetVersion}，跳过版本提交，直接创建 Release`)
  }
  summary.commit = commit

  const tag = `v${plan.targetVersion}`
  const notesFile = path.join(os.tmpdir(), `dsh-release-notes-${Date.now()}.md`)
  fs.writeFileSync(notesFile, plan.notes, 'utf8')
  let release
  try {
    release = ghCreateRelease({
      owner: git.remote.owner,
      repo: git.remote.repo,
      tag,
      target: git.branch,
      title: tag,
      notesFile,
    })
  } finally {
    fs.rmSync(notesFile, { force: true })
  }
  summary.releaseUrl = release.url
  say(`GitHub Release: ${release.url}`)
  if (!tagExists(repoRoot, tag)) {
    run('git', ['tag', tag, commit], { cwd: repoRoot })
    say(`本地已补打 tag ${tag}`)
  }

  const runInfo = await ghFindReleaseRun({
    owner: git.remote.owner,
    repo: git.remote.repo,
    workflowFile,
    tag,
    onTick: () => say('等待 publish workflow 出现在 Actions…'),
  })
  summary.actionsUrl = runInfo.url
  say(`Actions run: ${runInfo.url}（等待完成）`)
  const finished = await ghWatchRun({
    owner: git.remote.owner,
    repo: git.remote.repo,
    runId: runInfo.databaseId,
    onTick: (tick) => say(`Actions 状态：${tick.status ?? 'unknown'}`),
  })
  say(`Actions 成功（${finished.conclusion}）`)

  await waitForNpmVersion(pkg.name, plan.targetVersion, {
    timeoutMs: 5 * 60_000,
    intervalMs: 5000,
    onTick: () => say(`等待 npm 上出现 ${pkg.name}@${plan.targetVersion}…`),
  })

  const verification = await verifyRelease({
    repoRoot,
    version: plan.targetVersion,
    expectTrusted: true,
    expectActions: true,
  })
  summary.verification = {
    ok: verification.ok,
    errors: verification.errors,
    warnings: verification.warnings,
    npm: verification.checks.npm,
    tagCommit: verification.checks.tagCommit,
    localPack: verification.checks.localPack,
  }
  if (!verification.ok) {
    throw new SkillError(
      'VERIFY_FAILED',
      `发布流程已跑完，但验收未通过：\n${verification.errors.join('\n')}`,
      { summary, verification },
    )
  }
  return { ...summary, repoSlug: git.remote.fullName, releaseUrl: release.url, actionsUrl: runInfo.url }
}

/** Human-readable plan summary for --dry-run and logs. */
export function describePlan(plan) {
  return [
    `包：${plan.packageName}`,
    `版本：${plan.currentVersion} → ${plan.targetVersion}（${plan.reason}）`,
    `基线 tag：${plan.baselineTag ?? '（无）'}`,
    `提交数：${plan.commits.length}`,
    'Release 说明：',
    plan.notes,
  ].join('\n')
}
