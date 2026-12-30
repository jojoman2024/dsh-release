#!/usr/bin/env node
/**
 * Daily release: GitHub Release -> publish workflow -> npm, then verify.
 * `node scripts/release.mjs [--version X] [--bump patch|minor|major] [--notes TEXT] [--dry-run]`
 */
import path from 'node:path'
import { parseArgs, boolFlag } from './lib/args.mjs'
import { errorInfo } from './lib/errors.mjs'
import { run } from './lib/proc.mjs'
import { gitState } from './lib/git.mjs'
import { readPackage } from './lib/package.mjs'
import { ghUser } from './lib/github.mjs'
import { fetchPackageDoc, npmWhoami } from './lib/npm-registry.mjs'
import { buildReleasePlan, performRelease, describePlan } from './lib/release-core.mjs'

const USAGE = `用法：node scripts/release.mjs [--version X.Y.Z] [--bump patch|minor|major] [--notes "说明"] [--repo <目录>] [--dry-run] [--skip-tests]

- 不给 --version/--bump 时，按上个 tag 以来的提交自动推断版本号。
- 只有明确说「发版」才执行；此脚本会 commit、push、创建并发布 GitHub Release、等待 Actions 与 npm。`

const { flags } = parseArgs(process.argv.slice(2))
if (boolFlag(flags.help)) {
  console.log(USAGE)
  process.exit(0)
}

const repoRoot = path.resolve(flags.repo || process.cwd())
const dryRun = boolFlag(flags['dry-run'])
const skipTests = boolFlag(flags['skip-tests'])
const seen = new Set()
const say = (message) => {
  if (!message || seen.has(message)) return
  seen.add(message)
  console.log(message)
}

try {
  const pkg = readPackage(repoRoot)
  const git = gitState(repoRoot)
  if (!git.isRepo) throw Object.assign(new Error(`${repoRoot} 不是 Git 仓库`), { code: 'NOT_GIT_REPO' })
  if (!ghUser()) {
    throw Object.assign(new Error('gh 未登录；请先运行 gh auth login'), { code: 'GH_NOT_AUTHENTICATED' })
  }
  if (!npmWhoami()) {
    throw Object.assign(new Error('npm 未登录；请先完成 npm 登录'), { code: 'NPM_NOT_AUTHENTICATED' })
  }
  const doc = await fetchPackageDoc(pkg.name)
  if (!doc) {
    throw Object.assign(
      new Error(`npm 上还没有 ${pkg.name}；这是首次开通，请按 references/bootstrap.md 执行 bootstrap。`),
      { code: 'NPM_PACKAGE_MISSING' },
    )
  }
  const plan = buildReleasePlan({
    repoRoot,
    pkg,
    doc,
    versionArg: typeof flags.version === 'string' ? flags.version : null,
    bumpArg: typeof flags.bump === 'string' ? flags.bump : null,
    notesArg: typeof flags.notes === 'string' ? flags.notes : '',
  })

  const result = await performRelease({ repoRoot, plan, dryRun, skipTests, say })
  if (dryRun) {
    console.log(describePlan(plan))
    console.log('（dry-run：没有修改文件、没有推送、没有创建 Release、没有发布 npm）')
    process.exit(0)
  }

  console.log('')
  console.log(`已发布 ${result.packageName}@${result.toVersion}`)
  console.log(`GitHub Release: ${result.releaseUrl}`)
  console.log(`Actions run: ${result.actionsUrl}`)
  console.log(`npm: ${result.npmUrl}`)
  console.log(`tag 提交: ${result.commit}`)
  console.log(`发布者: ${result.verification?.npm?.publisher ?? '未知'}${result.verification?.npm?.trustedPublisher ? '（Trusted Publisher）' : ''}`)
  console.log(`provenance: ${result.verification?.npm?.provenance ? '有' : '无'} · tarball 与本地一致: ${result.verification?.ok ? '是' : '否'}`)
} catch (error) {
  const info = errorInfo(error)
  console.error(`ERROR [${info.code}] ${info.message}`)
  if (info.details?.summary) {
    const s = info.details.summary
    if (s.releaseUrl) console.error(`GitHub Release: ${s.releaseUrl}`)
    if (s.actionsUrl) console.error(`Actions run: ${s.actionsUrl}`)
    if (s.npmUrl) console.error(`npm: ${s.npmUrl}`)
  }
  process.exit(1)
}
