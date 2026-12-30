import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { maskPrivacyText, scanText, scanTrackedFiles, scanHistory } from '../scripts/lib/privacy.mjs'
import { applyProxy, normalizeProxy, resolveProxy } from '../scripts/lib/proxy.mjs'
import { tempDir, initRepo, commitAll, write, git } from './helpers.mjs'

// Sensitive samples are assembled at runtime so this test file itself does not
// trip the privacy scanner when the skill repo is used as a release target.
const sampleWindows = `C:${'\\'}Users${'\\'}Alice${'\\'}project${'\\'}config.json`
const samplePosix = '/' + 'home' + '/bob/secret.txt'
const sampleNpmToken = 'npm_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4'
const sampleGithubToken = 'ghp_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6'
const sampleTunnel = 'https://' + 'abc123' + '.vicp.fun' + ':58596/'
const sampleSession = 'session-' + '4ed3bb89'

test('privacy rules detect and mask local paths, tokens, tunnel urls and session ids', () => {
  const text = [sampleWindows, samplePosix, sampleNpmToken, sampleGithubToken, sampleTunnel, sampleSession].join('\n')
  const matches = scanText(text)
  const rules = new Set(matches.map((match) => match.rule))
  for (const rule of ['windows-user-path', 'posix-home-path', 'npm-token', 'github-token', 'tunnel-url', 'session-id']) {
    assert.ok(rules.has(rule), `expected rule ${rule}; got ${[...rules].join(',')}`)
  }
  const masked = maskPrivacyText(text)
  assert.doesNotMatch(masked, /Alice|bob|A1b2C3d4|Z9y8X7w6|abc123|4ed3bb89/)
  assert.match(masked, /Users\/<user>/)
})

test('clean text has no privacy matches', () => {
  assert.deepEqual(scanText('node scripts/release.mjs --proxy 10808\nhttps://github.com/owner/repo\n~/.dsh/skills/release'), [])
})

test('scanTrackedFiles includes untracked but non-ignored files', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  initRepo(dir, { name: 'fixture-privacy-pkg', version: '0.1.0' })
  const untracked = path.join(dir, 'docs', 'notes.md')
  write(untracked, `local path: ${sampleWindows}\n`)
  const withUntracked = scanTrackedFiles(dir)
  assert.equal(withUntracked.supported, true)
  assert.ok(withUntracked.matches.some((match) => match.file === 'docs/notes.md' && match.rule === 'windows-user-path'))
  // once tracked, it is still caught
  commitAll(dir, 'docs: add notes')
  assert.ok(scanTrackedFiles(dir).matches.some((match) => match.file === 'docs/notes.md'))
})

test('history scan detects a removed sensitive file and current scan passes', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  initRepo(dir, { name: 'fixture-privacy-pkg', version: '0.1.0' })
  const file = path.join(dir, 'notes.md')
  write(file, `relay: ${sampleTunnel}\n`)
  commitAll(dir, 'docs: add notes')
  fs.rmSync(file)
  commitAll(dir, 'docs: remove notes')
  assert.equal(scanTrackedFiles(dir).matches.length, 0)
  const history = scanHistory(dir)
  assert.ok(history.hits.length > 0)
  assert.ok(history.hits.some((hit) => hit.file === 'notes.md'))
})

test('normalizeProxy accepts ports, host:port and full proxy urls', () => {
  assert.equal(normalizeProxy('10808'), 'http://127.0.0.1:10808')
  assert.equal(normalizeProxy('127.0.0.1:10808'), 'http://127.0.0.1:10808')
  assert.equal(normalizeProxy('http://127.0.0.1:10808'), 'http://127.0.0.1:10808')
  assert.equal(normalizeProxy('socks5h://127.0.0.1:10808'), 'socks5h://127.0.0.1:10808')
})

test('resolveProxy honors --proxy and applyProxy exports proxy env vars', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  initRepo(dir, { name: 'fixture-proxy-pkg', version: '0.1.0' })
  const flag = resolveProxy({ flag: '10808', repoRoot: dir })
  assert.deepEqual(flag, { url: 'http://127.0.0.1:10808', source: '--proxy' })
  const saved = { ...process.env }
  t.after(() => {
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'RELEASE_SKILL_PROXY']) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })
  const applied = applyProxy({ flag: 'socks5h://127.0.0.1:10808', repoRoot: dir })
  assert.equal(applied.url, 'socks5h://127.0.0.1:10808')
  assert.equal(process.env.HTTPS_PROXY, 'socks5h://127.0.0.1:10808')
  assert.equal(process.env.https_proxy, 'socks5h://127.0.0.1:10808')
})
