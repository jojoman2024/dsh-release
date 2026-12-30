#!/usr/bin/env node
/**
 * First-time setup: GitHub repo + npm package + release workflow + Trusted Publisher.
 *
 * Fresh package path (npm has no such package):
 *   1. commit/push repo metadata (without workflow)
 *   2. local WebAuthn `npm publish` of the first version
 *   3. create and publish the first GitHub Release (workflow not yet on the
 *      default branch, so it does not trigger a duplicate publish)
 *   4. configure Trusted Publisher via `npm trust github` (WebAuthn)
 *   5. verify, then commit/push publish.yml
 *
 * Existing package path (npm package already exists under your account):
 *   add workflow -> configure Trusted Publisher if needed -> release next version.
 *
 * Running this script mutates external state; pass --confirm only after the user
 * has confirmed repository name, npm name and visibility once.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs, boolFlag } from './lib/args.mjs'
import { SkillError, errorInfo } from './lib/errors.mjs'
import { run, runOrThrow, retryAsync } from './lib/proc.mjs'
import { gitState, findGitRoot, gitUser, findBaselineTag, commitsSince, tagExists } from './lib/git.mjs'
import { ghUser, ghRepoExists, ghCreateRepo, ghCreateRelease } from './lib/github.mjs'
import {
  readPackage,
  writePackage,
  validatePackageBasics,
  preparePublishMetadata,
  ensureMitLicense,
  isDshPlugin,
} from './lib/package.mjs'
import { checkPack } from './lib/pack.mjs'
import { detectPackageManager, renderPublishWorkflow, resolveWorkflow } from './lib/workflow.mjs'
import {
  fetchPackageDoc,
  getLatestVersion,
  getVersionMeta,
  isMaintainer,
  isTrustedPublish,
  npmWhoami,
  waitForNpmVersion,
  trustArgs,
} from './lib/npm-registry.mjs'
import { runInteractiveNpm } from './lib/pty-npm.mjs'
import { generateReleaseNotes } from './lib/notes.mjs'
import { chooseTargetVersion } from './lib/version-plan.mjs'
import { buildReleasePlan, performRelease } from './lib/release-core.mjs'
import { verifyRelease } from './lib/verify.mjs'
import { applyProxy } from './lib/proxy.mjs'
import { assertNoPrivacy, assertNoHistoryPrivacy } from './lib/privacy.mjs'

const USAGE = `用法：node scripts/bootstrap.mjs [--repo <目录>] [--owner <GitHub 用户>] [--repo-name <仓库名>] [--proxy <url|端口>]
       [--visibility public|private] [--license MIT] [--version X.Y.Z] [--bump patch|minor|major]
       [--notes "说明"] [--confirm] [--dry-run] [--skip-tests] [--allow-history-privacy]

- 用户首次确认后加 --confirm 才执行（会建 GitHub 仓库、写 package.json、发布 npm、配 Trusted Publisher）。
- --dry-run 只打印计划，不改任何东西。
- --version/--bump 用于「npm 包已存在但还没配发布流程」时决定下一版本；新包默认用 package.json 的 version。`

const { flags } = parseArgs(process.argv.slice(2))
if (boolFlag(flags.help)) {
  console.log(USAGE)
  process.exit(0)
}

const dryRun = boolFlag(flags['dry-run'])
const confirm = boolFlag(flags.confirm)
const skipTests = boolFlag(flags['skip-tests'])
const visibility = flags.visibility === 'private' ? 'private' : 'public'
const versionArg = typeof flags.version === 'string' ? flags.version : null
const bumpArg = typeof flags.bump === 'string' ? flags.bump : null
const notesArg = typeof flags.notes === 'string' ? flags.notes : ''

let repoRoot = path.resolve(flags.repo || process.cwd())
const foundRoot = findGitRoot(repoRoot)
if (foundRoot) repoRoot = foundRoot
applyProxy({ flag: typeof flags.proxy === 'string' ? flags.proxy : null, repoRoot })

const seen = new Set()
const say = (message) => {
  if (!message || seen.has(message)) return
  seen.add(message)
  console.log(message)
}

function inferRepoName(packageName, root) {
  const base = String(packageName ?? '').split('/').pop() || path.basename(root)
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned || 'package'
}

function ensureGitRepo(root) {
  let state = gitState(root)
  if (!state.isRepo) {
    runOrThrow('git', ['init', '-b', 'main'], { cwd: root })
    say('已初始化 Git 仓库（main 分支）')
    state = gitState(root)
  }
  if (!state.hasCommits) {
    const identity = gitUser(root)
    if (!identity.name || !identity.email) {
      throw new SkillError('GIT_IDENTITY_MISSING', 'Git 缺少 user.name / user.email；请先配置后再试')
    }
    const ignoreFile = path.join(root, '.gitignore')
    if (!fs.existsSync(ignoreFile)) {
      fs.writeFileSync(ignoreFile, 'node_modules/\n*.tgz\n.DS_Store\n', 'utf8')
      say('已创建 .gitignore（node_modules、*.tgz、.DS_Store）')
    }
    if (fs.existsSync(path.join(root, 'node_modules'))) {
      const ignored = run('git', ['check-ignore', '-q', 'node_modules'], { cwd: root })
      if (!ignored.ok) {
        throw new SkillError('NODE_MODULES_NOT_IGNORED', 'node_modules 没有被 .gitignore 忽略；拒绝创建包含依赖目录的初始提交')
      }
    }
    runOrThrow('git', ['add', '-A'], { cwd: root })
    runOrThrow('git', ['commit', '-m', 'chore: initial commit'], { cwd: root })
    say('已创建初始提交')
    state = gitState(root)
  }
  return state
}

async function pushBranch(root, branch, label = 'git push') {
  return retryAsync(
    () => {
      const result = run('git', ['push', '-u', 'origin', branch], { cwd: root })
      if (!result.ok) {
        throw new SkillError(
          'GIT_PUSH_FAILED',
          `git push 失败（exit ${result.status}）：${(result.stderr || result.stdout).trim().slice(0, 800)}`,
        )
      }
      return result
    },
    { attempts: 3, delayMs: 4000, onRetry: (attempt) => say(`${label} 失败，重试第 ${attempt + 1} 次…`) },
  )
}

function writePublishWorkflow(root, packageName, pkg) {
  const content = renderPublishWorkflow({
    packageName,
    packageManager: detectPackageManager(root, pkg),
    pkg,
  })
  const dir = path.join(root, '.github', 'workflows')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'publish.yml'), content, 'utf8')
  return content
}

function writeNotesFile(notes) {
  const file = path.join(os.tmpdir(), `dsh-release-first-notes-${Date.now()}.md`)
  fs.writeFileSync(file, notes, 'utf8')
  return file
}

try {
  const pkg = readPackage(repoRoot)
  validatePackageBasics(pkg)
  const ghLogin = ghUser()
  if (!ghLogin) throw new SkillError('GH_NOT_AUTHENTICATED', 'gh 未登录；请先运行 gh auth login')
  const npmUser = npmWhoami()
  if (!npmUser) throw new SkillError('NPM_NOT_AUTHENTICATED', 'npm 未登录；请先完成 npm 登录')

  let git = gitState(repoRoot)
  assertNoPrivacy(repoRoot)
  if (git.isRepo && git.hasCommits) {
    assertNoHistoryPrivacy(repoRoot, { allow: boolFlag(flags['allow-history-privacy']) })
  }
  if (git.isRepo && git.remoteUrl && !git.remote) {
    throw new SkillError('UNSUPPORTED_REMOTE', `origin remote 不是 GitHub 地址：${git.remoteUrl}`)
  }
  if (git.isRepo && git.hasCommits && !git.clean) {
    throw new SkillError(
      'DIRTY_TREE',
      `工作区有未提交改动，先提交或暂存后再开通：\n${git.changedFiles.slice(0, 20).join('\n')}`,
      { changedFiles: git.changedFiles },
    )
  }

  const owner = git.remote?.owner || (typeof flags.owner === 'string' ? flags.owner : ghLogin)
  const repoName = git.remote?.repo || (typeof flags['repo-name'] === 'string' ? flags['repo-name'] : inferRepoName(pkg.name, repoRoot))
  if (!/^[A-Za-z0-9._-]+$/.test(repoName)) {
    throw new SkillError('INVALID_REPO_NAME', `GitHub 仓库名不合法：${repoName}`)
  }

  const doc = await fetchPackageDoc(pkg.name)
  if (doc && !isMaintainer(doc, npmUser)) {
    throw new SkillError(
      'NPM_NAME_TAKEN',
      `npm 包名 ${pkg.name} 已被其他用户占用（维护者里没有 ${npmUser}）。请先确认新包名（可加 @${npmUser}/ 前缀）再重跑。`,
    )
  }
  const existingPackage = Boolean(doc)
  if (!pkg.license && !(typeof flags.license === 'string' && flags.license)) {
    throw new SkillError('LICENSE_REQUIRED', 'package.json 缺少 license。请先确认许可证，或加 --license MIT 让我写入 license 并生成 LICENSE。')
  }
  if (!git.remote && ghRepoExists(owner, repoName)) {
    throw new SkillError('REPO_EXISTS', `GitHub 上已存在 ${owner}/${repoName}，但本地没有对应 origin。请确认是否复用已有仓库（手工加 remote）或改名后重跑。`)
  }

  const prepared = preparePublishMetadata({
    pkg,
    owner,
    repoName,
    license: typeof flags.license === 'string' ? flags.license : null,
  })
  const currentWorkflow = resolveWorkflow(repoRoot)
  if (!existingPackage && currentWorkflow.preferred) {
    throw new SkillError(
      'WORKFLOW_PRESENT_FIRST_RELEASE',
      `首次发布前 ${currentWorkflow.preferred.file} 已经在仓库里；若它随 Release 触发会与本地首版发布重复。请先确认该 workflow 是否应该存在（首次开通场景请先移除/改名，或手工完成首版发布后再配置）。`,
    )
  }
  if (currentWorkflow.preferred && !currentWorkflow.preferred.hasIdToken) {
    throw new SkillError('WORKFLOW_NO_OIDC', `${currentWorkflow.preferred.file} 没有 id-token: write，无法用 OIDC 发布；请先按 bootstrap 协议修正 workflow。`)
  }

  let existingPlan = null
  if (existingPackage) {
    const latestNpm = getLatestVersion(doc)
    const baselineTag = findBaselineTag(repoRoot)
    const commits = commitsSince(repoRoot, baselineTag)
    const chosen = chooseTargetVersion({
      current: pkg.version,
      latestNpm,
      publishedVersions: Object.keys(doc.versions ?? {}),
      versionArg,
      bumpArg,
      baselineTag,
      commits,
    })
    existingPlan = { targetVersion: chosen.targetVersion, reason: chosen.reason, latestNpm, baselineTag, commits: commits.length }
  }

  const needsWorkflowCreation = !currentWorkflow.preferred
  const latestMeta = existingPackage ? getVersionMeta(doc, getLatestVersion(doc)) : null
  const needsTrust = existingPackage ? (needsWorkflowCreation || !isTrustedPublish(latestMeta)) : true

  const plan = {
    mode: existingPackage ? 'bootstrap-existing' : 'bootstrap-fresh',
    repoRoot,
    owner,
    repoName,
    visibility,
    packageName: pkg.name,
    currentVersion: pkg.version,
    targetVersion: existingPackage ? existingPlan.targetVersion : pkg.version,
    targetReason: existingPackage ? existingPlan.reason : '首次发布使用 package.json 的 version',
    existingPackage,
    metadataChanges: prepared.changes,
    metadataWarnings: prepared.warnings,
    workflowFile: currentWorkflow.preferred?.file ?? 'publish.yml',
    workflowAction: needsWorkflowCreation ? 'create-and-commit' : 'keep',
    needsTrust,
    licenseFileWillBeCreated: prepared.pkg.license === 'MIT' && !fs.existsSync(path.join(repoRoot, 'LICENSE')),
    steps: existingPackage
      ? ['commit/push workflow+metadata', 'configure Trusted Publisher (WebAuthn)', 'release next version via Release -> Actions -> npm']
      : ['commit/push metadata (no workflow yet)', 'local WebAuthn npm publish of first version', 'create first GitHub Release', 'configure Trusted Publisher (WebAuthn)', 'verify', 'commit/push publish.yml'],
  }

  if (dryRun) {
    console.log(JSON.stringify(plan, null, 2))
    process.exit(0)
  }
  if (!confirm) {
    throw new SkillError(
      'CONFIRM_REQUIRED',
      `请先向用户确认一次：GitHub 仓库 ${owner}/${repoName}（${visibility}）、npm 包 ${pkg.name}、${existingPackage ? `将发布版本 ${existingPlan.targetVersion}` : `首版 ${pkg.version}`}。确认后加 --confirm 重跑。`,
      { plan },
    )
  }

  say(`开始开通：${owner}/${repoName}（${visibility}） · npm ${pkg.name}${existingPackage ? ` · 目标版本 ${existingPlan.targetVersion}` : ` · 首版 ${pkg.version}`}`)
  git = ensureGitRepo(repoRoot)
  if (!git.clean) throw new SkillError('DIRTY_TREE', `工作区不干净：\n${git.changedFiles.slice(0, 20).join('\n')}`)

  if (prepared.changes.length > 0) writePackage(repoRoot, prepared.pkg)
  if (prepared.pkg.license === 'MIT') ensureMitLicense(repoRoot, owner)
  const pkg2 = readPackage(repoRoot)
  const pack = checkPack(repoRoot, pkg2)
  if (!pack.ok) {
    throw new SkillError(
      'PACK_MISSING_FILES',
      `npm 发布包缺少运行时入口：${pack.missing.join('、')}。请先修正 package.json 的 files/exports 并构建产物，再重跑。`,
      { missing: pack.missing },
    )
  }
  if (pack.warnings?.length) for (const warning of pack.warnings) say(`WARN: ${warning}`)

  const createWorkflowNow = existingPackage && needsWorkflowCreation
  if (createWorkflowNow) writePublishWorkflow(repoRoot, pkg2.name, pkg2)

  const filesToAdd = []
  if (prepared.changes.length > 0) filesToAdd.push('package.json')
  if (fs.existsSync(path.join(repoRoot, 'LICENSE')) && prepared.pkg.license === 'MIT' && !gitHasFile(repoRoot, 'LICENSE')) filesToAdd.push('LICENSE')
  if (createWorkflowNow) filesToAdd.push('.github/workflows/publish.yml')
  if (filesToAdd.length > 0) {
    runOrThrow('git', ['add', ...filesToAdd], { cwd: repoRoot })
    runOrThrow('git', ['commit', '-m', createWorkflowNow ? 'chore: prepare npm publishing and release workflow' : 'chore: prepare npm publishing'], { cwd: repoRoot })
    say(`已提交发布准备改动：${filesToAdd.join('、')}`)
  }

  let git2 = gitState(repoRoot)
  if (!git2.remote) {
    if (ghRepoExists(owner, repoName)) {
      throw new SkillError('REPO_EXISTS', `GitHub 上已存在 ${owner}/${repoName}，但本地没有对应 origin。请确认是否复用已有仓库（手工加 remote）或改名后重跑。`)
    }
    ghCreateRepo({ owner, repo: repoName, visibility, cwd: repoRoot, description: pkg2.description ?? '' })
    say(`GitHub 仓库已创建并推送：https://github.com/${owner}/${repoName}`)
    git2 = gitState(repoRoot)
  } else {
    await pushBranch(repoRoot, git2.branch, '推送仓库')
    say(`已推送分支 ${git2.branch} 到 ${owner}/${repoName}`)
  }

  if (!existingPackage) {
    say('开始首次 npm 发布（接下来会打开浏览器，请用安全密钥完成验证）…')
    await runInteractiveNpm({ args: ['publish', '--access', 'public'], cwd: repoRoot, label: '首次 npm publish' })
    await waitForNpmVersion(pkg2.name, pkg2.version, {
      timeoutMs: 5 * 60_000,
      intervalMs: 5000,
      onTick: () => say(`等待 npm 上出现 ${pkg2.name}@${pkg2.version}…`),
    })
    say(`首版已发布到 npm：${pkg2.name}@${pkg2.version}`)

    const tag = `v${pkg2.version}`
    const notes = generateReleaseNotes({
      commits: commitsSince(repoRoot, null),
      version: pkg2.version,
      previousTag: null,
      repo: `${owner}/${repoName}`,
      userNotes: notesArg,
    })
    const notesFile = writeNotesFile(notes)
    let release
    try {
      release = ghCreateRelease({
        owner,
        repo: repoName,
        tag,
        target: git2.branch,
        title: tag,
        notesFile,
      })
    } finally {
      fs.rmSync(notesFile, { force: true })
    }
    say(`首版 GitHub Release：${release.url}`)
    if (!tagExists(repoRoot, tag)) {
      runOrThrow('git', ['tag', tag], { cwd: repoRoot })
      say(`本地已补打 tag ${tag}`)
    }

    say('配置 npm Trusted Publisher（接下来会再次打开浏览器，请用安全密钥完成验证）…')
    await runInteractiveNpm({
      args: trustArgs({ packageName: pkg2.name, workflowFile: 'publish.yml', owner, repo: repoName }),
      cwd: repoRoot,
      label: 'npm trust github',
    })
    say('Trusted Publisher 已创建：GitHub Actions · publish.yml')

    const verification = await verifyRelease({
      repoRoot,
      version: pkg2.version,
      expectTrusted: false,
      expectActions: false,
    })
    if (!verification.ok) {
      throw new SkillError('VERIFY_FAILED', `首版发布后验收未通过：\n${verification.errors.join('\n')}`, { verification, releaseUrl: release.url })
    }
    say('首版 npm / GitHub Release 验收通过（本地发布，无 provenance 属正常）')

    writePublishWorkflow(repoRoot, pkg2.name, pkg2)
    runOrThrow('git', ['add', '.github/workflows/publish.yml'], { cwd: repoRoot })
    runOrThrow('git', ['commit', '-m', 'ci: auto-publish to npm on GitHub Release'], { cwd: repoRoot })
    const workflowCommit = runOrThrow('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).stdout.trim()
    await pushBranch(repoRoot, git2.branch, '推送 publish workflow')
    say(`已推送 publish workflow（${workflowCommit.slice(0, 7)}）；后续 Release 将自动同步 npm`)

    console.log('')
    console.log(`首次开通完成：${pkg2.name}@${pkg2.version}`)
    console.log(`GitHub 仓库: https://github.com/${owner}/${repoName}`)
    console.log(`GitHub Release: ${release.url}`)
    console.log(`npm: https://www.npmjs.com/package/${pkg2.name}/v/${pkg2.version}`)
    console.log(`workflow: .github/workflows/publish.yml（已推送到 ${git2.branch}）`)
    console.log('后续发版：/release 或 node scripts/release.mjs（无需安全密钥）')
  } else {
    say(`npm 包已存在（${pkg2.name}@${existingPlan.latestNpm ?? '?'}）；进入补配置 + 发版流程`)
    if (needsTrust) {
      say('配置 npm Trusted Publisher（接下来会打开浏览器，请用安全密钥完成验证）…')
      await runInteractiveNpm({
        args: trustArgs({ packageName: pkg2.name, workflowFile: currentWorkflow.preferred?.file ?? 'publish.yml', owner, repo: repoName }),
        cwd: repoRoot,
        label: 'npm trust github',
      })
      say('Trusted Publisher 已配置')
    }
    const freshPkg = readPackage(repoRoot)
    const freshDoc = await fetchPackageDoc(freshPkg.name)
    const releasePlan = buildReleasePlan({ repoRoot, pkg: freshPkg, doc: freshDoc, versionArg, bumpArg, notesArg })
    const result = await performRelease({ repoRoot, plan: releasePlan, dryRun: false, skipTests, say })
    console.log('')
    console.log(`开通并发布完成：${result.packageName}@${result.toVersion}`)
    console.log(`GitHub 仓库: https://github.com/${owner}/${repoName}`)
    console.log(`GitHub Release: ${result.releaseUrl}`)
    console.log(`Actions run: ${result.actionsUrl}`)
    console.log(`npm: ${result.npmUrl}`)
    console.log(`发布者: ${result.verification?.npm?.publisher ?? '未知'}${result.verification?.npm?.trustedPublisher ? '（Trusted Publisher）' : ''}`)
  }
  // PTY-backed npm steps can leave native handles behind; exit explicitly so
  // the caller always gets the final receipt instead of a hanging process.
  process.exit(0)
} catch (error) {
  const info = errorInfo(error)
  console.error(`ERROR [${info.code}] ${info.message}`)
  process.exit(1)
}

function gitHasFile(root, relative) {
  const result = run('git', ['ls-files', '--error-unmatch', relative], { cwd: root })
  return result.ok
}
