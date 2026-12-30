#!/usr/bin/env node
/**
 * Read-only preflight: inspect the current repo, GitHub/npm login, package,
 * registry state, release workflow and release version candidates.
 * Modes: bootstrap (first-time setup / repair), release (ongoing), blocked.
 */
import path from 'node:path'
import { parseArgs, boolFlag } from './lib/args.mjs'
import { errorInfo } from './lib/errors.mjs'
import { run } from './lib/proc.mjs'
import { gitState, findGitRoot, findBaselineTag, commitsSince } from './lib/git.mjs'
import { ghUser } from './lib/github.mjs'
import {
  readPackage,
  isDshPlugin,
  validatePackageBasics,
} from './lib/package.mjs'
import { checkPack } from './lib/pack.mjs'
import { detectPackageManager, resolveWorkflow } from './lib/workflow.mjs'
import { inferBump } from './lib/semver.mjs'
import {
  fetchPackageDoc,
  getLatestVersion,
  getVersionMeta,
  isMaintainer,
  isTrustedPublish,
  npmWhoami,
  npmVersion,
  provenanceOf,
} from './lib/npm-registry.mjs'
import { chooseTargetVersion } from './lib/version-plan.mjs'
import { applyProxy } from './lib/proxy.mjs'
import { privacyScan } from './lib/privacy.mjs'

const { flags } = parseArgs(process.argv.slice(2))
if (boolFlag(flags.help)) {
  console.log('用法：node scripts/preflight.mjs [--repo <目录>] [--proxy <url|端口>] [--json]')
  process.exit(0)
}

const cwd = path.resolve(flags.repo || process.cwd())
const repoRoot = findGitRoot(cwd) || cwd
const out = { ok: true, repoRoot, mode: 'blocked', blockers: [], notes: [] }
out.proxy = applyProxy({ flag: typeof flags.proxy === 'string' ? flags.proxy : null, repoRoot })
let pkg = null
let doc = null
let latest = null

try {
  try {
    pkg = readPackage(repoRoot)
    validatePackageBasics(pkg)
  } catch (error) {
    out.blockers.push(error?.code || 'INVALID_PACKAGE')
    out.packageError = error instanceof Error ? error.message : String(error)
  }

  const git = gitState(repoRoot)
  out.git = {
    isRepo: git.isRepo,
    branch: git.branch,
    hasCommits: git.hasCommits,
    clean: git.clean,
    changedFiles: git.changedFiles.length,
    remote: git.remote ? { owner: git.remote.owner, repo: git.remote.repo, url: git.remote.httpsUrl } : null,
  }

  const gh = ghUser()
  out.gh = { authenticated: Boolean(gh), user: gh }
  const npmUser = npmWhoami()
  const registry = run('npm', ['config', 'get', 'registry'])
  out.npm = {
    authenticated: Boolean(npmUser),
    user: npmUser,
    registry: registry.ok ? registry.stdout.trim() : null,
    version: npmVersion(),
  }

  if (!gh) out.blockers.push('GH_NOT_AUTHENTICATED')
  if (!npmUser) out.blockers.push('NPM_NOT_AUTHENTICATED')
  if (git.isRepo && git.hasCommits && !git.clean) out.blockers.push('DIRTY_TREE')

  const privacy = privacyScan(repoRoot, { history: git.isRepo && git.hasCommits })
  out.privacy = {
    currentCount: privacy.current.length,
    current: privacy.current.slice(0, 20),
    historyCount: privacy.history.hits.length,
    history: privacy.history.hits.slice(0, 10),
    historyScannedCommits: privacy.history.scannedCommits,
  }
  if (privacy.current.length > 0) out.blockers.push('PRIVACY_FOUND')
  if (privacy.history.hits.length > 0) {
    out.notes.push('历史提交里存在本机路径/token/隧道地址等敏感模式：当前文件干净也可能已进入公开历史；要彻底去除需重写历史（见 troubleshooting：隐私信息）')
  }

  if (pkg) {
    let pack = null
    let packError = null
    try {
      pack = checkPack(repoRoot, pkg)
    } catch (error) {
      packError = error instanceof Error ? error.message : String(error)
    }
    const manager = detectPackageManager(repoRoot, pkg)
    out.package = {
      name: pkg.name,
      version: pkg.version,
      private: pkg.private === true,
      license: pkg.license ?? null,
      isDshPlugin: isDshPlugin(pkg),
      packageManager: manager.name,
      packOk: pack?.ok ?? null,
      packMissing: pack?.missing ?? [],
      packWarnings: [
        ...(pack && !pack.hasReadme ? ['README.md 不在发布包内'] : []),
        ...(pack && !pack.hasLicense ? ['LICENSE 不在发布包内'] : []),
      ],
      packError,
    }
    if (!pkg.license) out.blockers.push('LICENSE_REQUIRED')
    if (pack && !pack.ok) out.blockers.push('PACK_MISSING_FILES')
    if (packError) out.blockers.push('PACK_CHECK_FAILED')

    try {
      doc = await fetchPackageDoc(pkg.name)
    } catch (error) {
      out.blockers.push('REGISTRY_UNAVAILABLE')
      out.registryError = error instanceof Error ? error.message : String(error)
    }
    if (doc !== undefined) {
      latest = getLatestVersion(doc)
      const latestMeta = latest ? getVersionMeta(doc, latest) : null
      const owned = doc ? isMaintainer(doc, npmUser) : null
      const publishedVersions = Object.keys(doc?.versions ?? {})
      out.published = {
        exists: Boolean(doc),
        latest,
        ownedByMe: owned,
        versionPublished: publishedVersions.includes(pkg.version),
        versions: publishedVersions,
        publisher: latestMeta?._npmUser?.name ?? null,
        trustedPublisher: latestMeta?._npmUser?.trustedPublisher ?? null,
        provenance: Boolean(provenanceOf(latestMeta)),
        latestTrustedPublish: isTrustedPublish(latestMeta),
      }
      if (doc && !owned) out.blockers.push('NPM_NAME_TAKEN')
    }
  }

  const workflow = resolveWorkflow(repoRoot)
  out.workflow = {
    files: workflow.workflows.map((item) => item.file),
    preferred: workflow.preferred?.file ?? null,
    hasIdToken: workflow.preferred?.hasIdToken ?? false,
  }
  if (workflow.preferred && !workflow.preferred.hasIdToken) out.blockers.push('WORKFLOW_NO_OIDC')

  if (git.isRepo && git.hasCommits && pkg) {
    const baselineTag = findBaselineTag(repoRoot)
    if (!baselineTag) out.notes.push('本地没有 v* 版本 tag；自动推断版本会失败：先 git fetch --tags，或在请求里指定版本号')
    const commits = commitsSince(repoRoot, baselineTag)
    let suggestedVersion = null
    let versionError = null
    if (doc && latest !== null) {
      try {
        suggestedVersion = chooseTargetVersion({
          current: pkg.version,
          latestNpm: latest,
          publishedVersions: Object.keys(doc?.versions ?? {}),
          baselineTag,
          commits,
        }).targetVersion
      } catch (error) {
        versionError = { code: error?.code ?? 'VERSION_ERROR', message: error instanceof Error ? error.message : String(error) }
      }
    }
    out.release = {
      baselineTag,
      commitsSince: commits.length,
      inferredBump: commits.length > 0 ? inferBump(commits) : null,
      suggestedVersion,
      versionError,
    }
  }

  const hasRemote = Boolean(out.git.remote)
  const hasWorkflow = Boolean(workflow.preferred)
  const hasDoc = Boolean(doc)
  const owned = out.published?.ownedByMe

  if (!pkg) {
    out.mode = 'blocked'
  } else if (!out.npm.authenticated || !out.gh.authenticated) {
    out.mode = hasDoc && hasRemote && hasWorkflow ? 'release' : 'bootstrap'
  } else if (hasDoc && owned === false) {
    out.mode = 'blocked'
  } else if (!git.isRepo || !git.hasCommits || !hasRemote || !hasDoc || !hasWorkflow || !out.workflow.hasIdToken) {
    out.mode = 'bootstrap'
  } else {
    out.mode = 'release'
  }
  if (out.blockers.includes('REGISTRY_UNAVAILABLE')) out.mode = 'blocked'
  if (out.blockers.includes('NPM_NAME_TAKEN')) out.mode = 'blocked'
  if (out.blockers.includes('PRIVACY_FOUND')) out.mode = 'blocked'

  if (out.mode === 'bootstrap') {
    out.notes.push('检测到首次开通或缺少发布配置（GitHub remote / npm 包 / publish workflow / Trusted Publisher 之一）')
    if (hasDoc) out.notes.push('npm 包已存在：bootstrap 会走「补配置」路径（先配 Trusted Publisher 和 workflow，再发下一版本）')
    if (out.blockers.includes('DIRTY_TREE')) out.notes.push('工作区有不干净改动；bootstrap 会要求先处理')
  }
  if (out.mode === 'release') {
    out.notes.push('发布配置看起来齐全；日常发版按 release 协议执行')
  }
  out.next = out.mode === 'release' ? 'references/release.md' : out.mode === 'bootstrap' ? 'references/bootstrap.md' : 'references/troubleshooting.md'
} catch (error) {
  out.ok = false
  out.error = errorInfo(error)
  out.mode = 'blocked'
}

if (boolFlag(flags.json)) {
  console.log(JSON.stringify(out, null, 2))
} else {
  console.log(`模式：${out.mode}${out.ok ? '' : '（检查出错）'}`)
  if (out.blockers.length > 0) console.log(`阻塞项：${out.blockers.join(' / ')}`)
  if (out.git) console.log(`Git：${out.git.isRepo ? `${out.git.branch || '(detached)'} · ${out.git.clean ? '干净' : '有改动'}` : '不是仓库'}${out.git.remote ? ` · ${out.git.remote.owner}/${out.git.remote.repo}` : ' · 无 GitHub remote'}`)
  if (out.package) console.log(`包：${out.package.name}@${out.package.version}（${out.package.packageManager}${out.package.isDshPlugin ? ' / DSH 插件' : ''}）`)
  if (out.published) console.log(`npm：${out.published.exists ? `已存在 · latest ${out.published.latest}` : '尚未发布'}${out.published.exists ? ` · 维护者=${out.published.ownedByMe}` : ''}`)
  if (out.workflow) console.log(`workflow：${out.workflow.preferred ?? '（无）'}`)
  if (out.privacy && out.privacy.currentCount > 0) console.log(`隐私：当前文件命中 ${out.privacy.currentCount} 处（需先清理）`)
  if (out.release) console.log(`版本基线：${out.release.baselineTag ?? '（无）'} · 后续提交 ${out.release.commitsSince} · 建议版本 ${out.release.suggestedVersion ?? '（需指定）'}`)
  if (out.release?.versionError) console.log(`版本提示：${out.release.versionError.message}`)
  if (out.error) console.log(`错误：${out.error.code} ${out.error.message}`)
  console.log(`下一步：${out.next}`)
}
