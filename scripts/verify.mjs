#!/usr/bin/env node
/**
 * Verify a release: GitHub Release, Actions run, npm publisher/provenance,
 * gitHead, and that the published tarball matches the local checkout.
 */
import path from 'node:path'
import { parseArgs, boolFlag } from './lib/args.mjs'
import { errorInfo } from './lib/errors.mjs'
import { verifyRelease } from './lib/verify.mjs'
import { applyProxy } from './lib/proxy.mjs'

const { flags } = parseArgs(process.argv.slice(2))
if (boolFlag(flags.help)) {
  console.log('用法：node scripts/verify.mjs [--version X.Y.Z] [--repo <目录>] [--proxy <url|端口>] [--allow-local-publish] [--no-tarball] [--json]')
  process.exit(0)
}

const repoRoot = path.resolve(flags.repo || process.cwd())
applyProxy({ flag: typeof flags.proxy === 'string' ? flags.proxy : null, repoRoot })
const allowLocal = boolFlag(flags['allow-local-publish'])
const json = boolFlag(flags.json)

try {
  const result = await verifyRelease({
    repoRoot,
    version: typeof flags.version === 'string' ? flags.version : null,
    expectTrusted: !allowLocal,
    expectActions: !allowLocal,
    checkTarball: !boolFlag(flags['no-tarball']),
  })
  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(`验收${result.ok ? '通过' : '未通过'}：${result.packageName}@${result.version}`)
    if (result.releaseUrl) console.log(`GitHub Release: ${result.releaseUrl}`)
    if (result.actionsUrl) console.log(`Actions: ${result.actionsUrl}`)
    console.log(`npm: ${result.npmUrl}`)
    if (result.checks.npm) {
      console.log(`发布者: ${result.checks.npm.publisher}${result.checks.npm.trustedPublisher ? `（oidc ${result.checks.npm.trustedPublisher.oidcConfigId}）` : ''}`)
      console.log(`provenance: ${result.checks.npm.provenance ? '有' : '无'} · gitHead: ${result.checks.npm.gitHead ?? '无'}`)
    }
    if (result.checks.localPack) console.log(`本地 pack shasum: ${result.checks.localPack.shasum}`)
    for (const warning of result.warnings) console.log(`WARN: ${warning}`)
    for (const error of result.errors) console.log(`ERROR: ${error}`)
  }
  process.exit(result.ok ? 0 : 1)
} catch (error) {
  const info = errorInfo(error)
  if (json) console.log(JSON.stringify({ ok: false, ...info }, null, 2))
  else console.error(`ERROR [${info.code}] ${info.message}`)
  process.exit(1)
}
