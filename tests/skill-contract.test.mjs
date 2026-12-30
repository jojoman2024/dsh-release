import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relative) => fs.readFileSync(path.join(skillRoot, relative), 'utf8')

test('SKILL.md has a valid, minimal frontmatter and router body', () => {
  const raw = fs.readFileSync(path.join(skillRoot, 'SKILL.md'))
  assert.notEqual(raw[0], 0xef, 'SKILL.md must not start with a UTF-8 BOM')
  const text = raw.toString('utf8')
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  assert.ok(match, 'frontmatter block present')
  const frontmatter = match[1]
  const name = frontmatter.match(/^name:\s*(.+)$/m)?.[1]?.trim()
  const description = frontmatter.match(/^description:\s*(.+)$/m)?.[1]?.trim()
  assert.equal(name, 'release')
  assert.ok(description && description.length >= 20 && description.length <= 220, `description length ${description?.length}`)
  assert.doesNotMatch(text, /disable-model-invocation|user-invocable/, 'invocation switches stay at their defaults')
  assert.ok(text.length < 4000, `SKILL.md body stays a short router (${text.length} chars)`)
  assert.match(text, /preflight\.mjs/)
  assert.match(text, /references\/release\.md/)
  assert.match(text, /references\/bootstrap\.md/)
  assert.match(text, /references\/troubleshooting\.md/)
  assert.match(text, /references\/verify\.md/)
})

test('all referenced protocols and scripts exist', () => {
  for (const relative of [
    'references/bootstrap.md',
    'references/release.md',
    'references/verify.md',
    'references/troubleshooting.md',
    'scripts/preflight.mjs',
    'scripts/bootstrap.mjs',
    'scripts/release.mjs',
    'scripts/verify.mjs',
    'scripts/pty-npm.mjs',
    'scripts/install.mjs',
    'assets/publish.workflow.yml',
    'README.md',
    'LICENSE',
  ]) {
    assert.equal(fs.existsSync(path.join(skillRoot, relative)), true, `missing ${relative}`)
  }
})

test('README documents the token-light loading and first-2FA model', () => {
  const readme = read('README.md')
  assert.match(readme, /name \+ 一句话描述/)
  assert.match(readme, /SKILL\.md/)
  assert.match(readme, /Trusted Publisher/)
  assert.match(readme, /Security Key/)
})
