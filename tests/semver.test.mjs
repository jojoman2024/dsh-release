import test from 'node:test'
import assert from 'node:assert/strict'
import {
  bumpVersion,
  compareVersions,
  inferBump,
  isVersion,
  maxVersion,
  normalizeVersion,
  parseVersion,
} from '../scripts/lib/semver.mjs'

test('parses and compares semver values', () => {
  assert.equal(isVersion('1.2.3'), true)
  assert.equal(isVersion('v1.2.3'), true)
  assert.equal(isVersion('1.2'), false)
  assert.equal(normalizeVersion('v1.2.3'), '1.2.3')
  assert.equal(compareVersions('1.2.3', '1.2.10') < 0, true)
  assert.equal(compareVersions('2.0.0', '1.9.9') > 0, true)
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0') < 0, true)
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.10') < 0, true)
  assert.equal(maxVersion('1.0.0', '1.2.0', '0.9.0'), '1.2.0')
  assert.deepEqual(parseVersion('1.2.3').prerelease, [])
})

test('bumps patch / minor / major', () => {
  assert.equal(bumpVersion('1.2.3', 'patch'), '1.2.4')
  assert.equal(bumpVersion('1.2.3', 'minor'), '1.3.0')
  assert.equal(bumpVersion('1.2.3', 'major'), '2.0.0')
  assert.throws(() => bumpVersion('1.2.3', 'wat'), /未知的 bump/)
})

test('infers bump from conventional commits', () => {
  assert.equal(inferBump([{ subject: 'fix: handle empty input' }, { subject: 'docs: readme' }]), 'patch')
  assert.equal(inferBump([{ subject: 'feat(ui): add picker' }, { subject: 'fix: typo' }]), 'minor')
  assert.equal(inferBump([{ subject: 'feat!: change protocol' }]), 'major')
  assert.equal(inferBump([{ subject: 'refactor: x', body: 'BREAKING CHANGE: api changed' }]), 'major')
  assert.equal(inferBump([{ subject: 'feat(scope): add' }]), 'minor')
})
