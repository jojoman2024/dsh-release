import fs from 'node:fs'
import path from 'node:path'
import { run, sleep } from './proc.mjs'
import { SkillError } from './errors.mjs'

export const NPM_REGISTRY = 'https://registry.npmjs.org/'

export function packageDocUrl(name) {
  return `${NPM_REGISTRY}${String(name).replace('/', '%2f')}`
}

export async function fetchPackageDoc(name) {
  let response
  try {
    response = await fetch(packageDocUrl(name), {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(20_000),
    })
  } catch (error) {
    throw new SkillError('REGISTRY_UNREACHABLE', `无法访问 npm registry：${error instanceof Error ? error.message : error}`)
  }
  if (response.status === 404) return null
  if (!response.ok) {
    throw new SkillError('REGISTRY_ERROR', `npm registry 返回 ${response.status}（${name}）`)
  }
  return response.json()
}

export function getLatestVersion(doc) {
  return doc?.['dist-tags']?.latest ?? null
}

export function getVersionMeta(doc, version) {
  return doc?.versions?.[version] ?? null
}

export function isMaintainer(doc, user) {
  if (!doc || !user) return false
  const maintainers = Array.isArray(doc.maintainers) ? doc.maintainers : []
  if (maintainers.some((entry) => (typeof entry === 'string' ? entry : entry?.name) === user)) return true
  const latest = getLatestVersion(doc)
  const publisher = latest ? getVersionMeta(doc, latest)?._npmUser?.name : null
  return publisher === user
}

export function npmWhoami() {
  const result = run('npm', ['whoami'])
  return result.ok ? result.stdout.trim() : null
}

export function npmVersion() {
  const result = run('npm', ['--version'])
  return result.ok ? result.stdout.trim() : null
}

export function trustedPublisherOf(meta) {
  return meta?._npmUser?.trustedPublisher ?? null
}

export function provenanceOf(meta) {
  return meta?.dist?.attestations?.provenance ?? null
}

export function isTrustedPublish(meta) {
  const publisher = meta?._npmUser
  return Boolean(publisher?.trustedPublisher?.oidcConfigId) || /github actions/i.test(publisher?.name ?? '')
}

export async function waitForNpmVersion(name, version, { timeoutMs = 5 * 60_000, intervalMs = 5000, onTick } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() <= deadline) {
    try {
      const doc = await fetchPackageDoc(name)
      const meta = getVersionMeta(doc, version)
      if (meta) return { doc, meta }
      if (onTick) onTick({ phase: 'waiting-npm', name, version })
    } catch (error) {
      lastError = error
    }
    await sleep(intervalMs)
  }
  throw new SkillError(
    'NPM_NOT_AVAILABLE',
    `等待 ${name}@${version} 出现在 npm 上超时${lastError ? `（${lastError.message}）` : ''}。包可能仍在 npm 处理中，或 Actions 尚未发布。`,
    { name, version },
  )
}

export async function downloadTarball(meta, destDir) {
  const url = meta?.dist?.tarball
  if (!url) throw new SkillError('NO_TARBALL_URL', 'npm 元数据里没有 dist.tarball')
  fs.mkdirSync(destDir, { recursive: true })
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new SkillError('TARBALL_DOWNLOAD_FAILED', `下载 tarball 失败：HTTP ${response.status}`)
  const filename = path.basename(new URL(url).pathname)
  const target = path.join(destDir, filename)
  fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()))
  return target
}

export function trustArgs({ packageName, workflowFile, owner, repo }) {
  return [
    'trust', 'github', packageName,
    '--file', workflowFile,
    '--repo', `${owner}/${repo}`,
    '--allow-publish',
    '-y',
  ]
}
