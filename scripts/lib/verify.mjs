import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { run } from './proc.mjs'
import { readPackage } from './package.mjs'
import { gitState, resolveCommit } from './git.mjs'
import { ghListReleaseRuns, ghReleaseView, ghTagCommit } from './github.mjs'
import { resolveWorkflow } from './workflow.mjs'
import {
  downloadTarball,
  fetchPackageDoc,
  getVersionMeta,
  isTrustedPublish,
  provenanceOf,
} from './npm-registry.mjs'
import { packDryRun } from './pack.mjs'

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

async function compareTarballFiles(meta, repoRoot, pkg, errors, checks) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-release-verify-'))
  try {
    const tgz = await downloadTarball(meta, tmp)
    const extracted = path.join(tmp, 'extract')
    fs.mkdirSync(extracted, { recursive: true })
    const tar = run('tar', ['-xzf', tgz, '-C', extracted])
    if (!tar.ok) {
      errors.push(`解包 npm tarball 失败：${(tar.stderr || '').trim().slice(0, 300)}`)
      return
    }
    const packageDir = path.join(extracted, 'package')
    const compareFiles = ['package.json']
    if (pkg?.dsh) compareFiles.push('lib/client.js')
    const compared = []
    for (const relative of compareFiles) {
      const packed = path.join(packageDir, relative)
      const local = path.join(repoRoot, relative)
      if (!fs.existsSync(packed)) {
        errors.push(`发布包缺少 ${relative}`)
        continue
      }
      if (!fs.existsSync(local)) {
        errors.push(`本地没有 ${relative}，无法与发布包比较`)
        continue
      }
      const same = sha256(packed) === sha256(local)
      compared.push({ file: relative, same })
      if (!same) errors.push(`${relative} 与本地文件不一致`)
    }
    checks.tarballFiles = compared
  } catch (error) {
    errors.push(`校验 npm tarball 内容失败：${error instanceof Error ? error.message : error}`)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

/**
 * Verify GitHub Release, Actions run, npm metadata and that the published
 * tarball matches the local checked-out files.
 */
export async function verifyRelease({
  repoRoot,
  version = null,
  expectTrusted = true,
  expectActions = expectTrusted,
  requireRelease = true,
  checkTarball = true,
} = {}) {
  const pkg = readPackage(repoRoot)
  const targetVersion = version || pkg.version
  const tag = `v${targetVersion}`
  const git = gitState(repoRoot)
  const owner = git.remote?.owner
  const repo = git.remote?.repo
  const errors = []
  const warnings = []
  const checks = {}
  const repoSlug = owner && repo ? `${owner}/${repo}` : null

  if (!repoSlug) {
    errors.push('没有可用的 GitHub remote，无法校验 GitHub Release/Actions')
  }

  let release = null
  if (repoSlug) {
    release = ghReleaseView(owner, repo, tag)
    checks.githubRelease = release
      ? { url: release.url, isDraft: release.isDraft, isPrerelease: release.isPrerelease, publishedAt: release.publishedAt }
      : null
    if (!release) {
      if (requireRelease) errors.push(`GitHub 上找不到 Release ${tag}`)
    } else if (release.isDraft) {
      errors.push(`Release ${tag} 仍是 draft（未发布）`)
    }
  }

  const workflow = resolveWorkflow(repoRoot)
  const workflowFile = workflow.preferred?.file ?? 'publish.yml'
  let runInfo = null
  if (repoSlug) {
    const runs = ghListReleaseRuns(owner, repo, workflowFile)
    const matched = runs.find((item) => item.headBranch === tag || item.displayTitle === tag) ?? null
    runInfo = matched
      ? { id: matched.databaseId, url: matched.url, status: matched.status, conclusion: matched.conclusion }
      : null
    checks.actions = runInfo
    if (!runInfo) {
      if (expectActions) errors.push(`找不到 tag ${tag} 的 Actions 运行（workflow ${workflowFile}）`)
      else warnings.push('没有找到对应 Actions 运行（首次本地发布可能还没有 workflow 运行）')
    } else if (runInfo.conclusion !== 'success' && runInfo.status === 'completed') {
      errors.push(`Actions 运行未成功：${runInfo.conclusion}（${runInfo.url}）`)
    } else if (runInfo.status !== 'completed') {
      errors.push(`Actions 运行尚未完成：${runInfo.status}（${runInfo.url}）`)
    }
  }

  const tagCommit = resolveCommit(repoRoot, tag) || (repoSlug ? ghTagCommit(owner, repo, tag) : null)
  checks.tagCommit = tagCommit

  let meta = null
  let doc = null
  try {
    doc = await fetchPackageDoc(pkg.name)
    meta = getVersionMeta(doc, targetVersion)
  } catch (error) {
    errors.push(`读取 npm registry 失败：${error instanceof Error ? error.message : error}`)
  }
  if (!meta) {
    errors.push(`npm 上找不到 ${pkg.name}@${targetVersion}`)
  } else {
    const trusted = isTrustedPublish(meta)
    const provenance = provenanceOf(meta)
    checks.npm = {
      url: `https://www.npmjs.com/package/${pkg.name}/v/${targetVersion}`,
      publisher: meta._npmUser?.name ?? null,
      trustedPublisher: meta._npmUser?.trustedPublisher ?? null,
      provenance: provenance ?? null,
      gitHead: meta.gitHead ?? null,
      shasum: meta.dist?.shasum ?? null,
      fileCount: meta.dist?.fileCount ?? null,
    }
    if (expectTrusted) {
      if (!trusted) errors.push(`npm 发布者不是 GitHub Actions / Trusted Publisher（实际：${meta._npmUser?.name ?? '未知'}）`)
      if (!provenance) errors.push('npm 元数据缺少 provenance attestation')
    } else if (!trusted) {
      warnings.push(`npm 发布者是 ${meta._npmUser?.name ?? '未知'}（首次本地发布没有 provenance 属正常）`)
    }
    if (tagCommit && meta.gitHead && meta.gitHead !== tagCommit) {
      errors.push(`npm gitHead ${meta.gitHead} 与 tag ${tag} 的提交 ${tagCommit} 不一致`)
    }
    if (meta.gitHead && meta.gitHead !== git.head && tagCommit === git.head) {
      // git.head === tag commit; no-op, kept for clarity.
    }
  }

  let localPack = null
  try {
    localPack = packDryRun(repoRoot)
    checks.localPack = { shasum: localPack.shasum, size: localPack.size, fileCount: localPack.files.length }
    if (meta?.dist?.shasum && localPack.shasum !== meta.dist.shasum) {
      errors.push(`本地 npm pack 的 shasum（${localPack.shasum}）与 npm 上 ${targetVersion} 的 dist.shasum（${meta.dist.shasum}）不一致；发布包内容可能不是当前提交`)
    }
  } catch (error) {
    errors.push(`本地 npm pack 检查失败：${error instanceof Error ? error.message : error}`)
  }

  if (checkTarball && meta?.dist?.tarball) {
    await compareTarballFiles(meta, repoRoot, pkg, errors, checks)
  }

  return {
    ok: errors.length === 0,
    packageName: pkg.name,
    version: targetVersion,
    tag,
    repoSlug,
    releaseUrl: release?.url ?? null,
    actionsUrl: runInfo?.url ?? null,
    npmUrl: `https://www.npmjs.com/package/${pkg.name}/v/${targetVersion}`,
    errors,
    warnings,
    checks,
  }
}
