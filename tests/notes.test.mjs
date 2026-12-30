import test from 'node:test'
import assert from 'node:assert/strict'
import { generateReleaseNotes } from '../scripts/lib/notes.mjs'

const commits = [
  { subject: 'feat: 新增发布 skill', body: '', shortHash: 'aaa1111' },
  { subject: 'fix: 修复标签校验', body: '', shortHash: 'bbb2222' },
  { subject: 'docs: 更新 README', body: '', shortHash: 'ccc3333' },
  { subject: 'chore(release): v0.1.0', body: '', shortHash: 'ddd4444' },
  { subject: 'Merge branch main', body: '', shortHash: 'eee5555' },
]

test('groups commits and adds compare link', () => {
  const notes = generateReleaseNotes({
    commits,
    version: '0.2.0',
    previousTag: 'v0.1.1',
    repo: 'owner/repo',
  })
  assert.match(notes, /### 新功能/)
  assert.match(notes, /- feat: 新增发布 skill \(aaa1111\)/)
  assert.match(notes, /### 修复/)
  assert.match(notes, /- fix: 修复标签校验 \(bbb2222\)/)
  assert.match(notes, /### 其他/)
  assert.match(notes, /- docs: 更新 README \(ccc3333\)/)
  assert.doesNotMatch(notes, /chore\(release\)|Merge branch/)
  assert.match(notes, /compare\/v0\.1\.1\.\.\.v0\.2\.0/)
})

test('breaking changes get their own section', () => {
  const notes = generateReleaseNotes({
    commits: [{ subject: 'feat!: break api', body: '', shortHash: 'fff6666' }],
    version: '1.0.0',
  })
  assert.match(notes, /### 破坏性变更/)
  assert.match(notes, /break api/)
})

test('user notes override and empty input never yields empty body', () => {
  assert.equal(
    generateReleaseNotes({ commits, version: '0.2.0', userNotes: ' 自定义说明 ' }),
    '自定义说明',
  )
  const empty = generateReleaseNotes({ commits: [], version: '0.1.0' })
  assert.ok(empty.length > 0)
  assert.match(empty, /本次发布包含版本更新/)
})
