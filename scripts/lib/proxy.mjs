/**
 * Proxy resolution used by the scripts before any git/gh/npm network call.
 * Order: --proxy flag > RELEASE_SKILL_PROXY > HTTPS_PROXY/ALL_PROXY/HTTP_PROXY
 * (upper/lower case) > git config http.proxy / https.proxy.
 *
 * Once resolved, HTTP(S)_PROXY/ALL_PROXY are set on process.env so child
 * commands (git, gh, npm, node-pty) inherit them.
 */
import { run } from './proc.mjs'

export function normalizeProxy(value) {
  const text = String(value ?? '').trim()
  if (!text) return null
  if (/^\d+$/.test(text)) return `http://127.0.0.1:${text}`
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return `http://${text}`
  return text
}

export function resolveProxy({ flag = null, repoRoot = process.cwd() } = {}) {
  const candidates = []
  if (flag) candidates.push({ value: flag, source: '--proxy' })
  for (const name of ['RELEASE_SKILL_PROXY', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'HTTP_PROXY', 'http_proxy']) {
    if (process.env[name]) candidates.push({ value: process.env[name], source: name })
  }
  for (const key of ['http.proxy', 'https.proxy']) {
    const result = run('git', ['config', '--get', key], { cwd: repoRoot })
    if (result.ok && result.stdout.trim()) candidates.push({ value: result.stdout.trim(), source: `git config ${key}` })
  }
  for (const candidate of candidates) {
    const url = normalizeProxy(candidate.value)
    if (url) return { url, source: candidate.source }
  }
  return null
}

export function applyProxy({ flag = null, repoRoot = process.cwd() } = {}) {
  const proxy = resolveProxy({ flag, repoRoot })
  if (!proxy) return null
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
    process.env[key] = proxy.url
  }
  return proxy
}
