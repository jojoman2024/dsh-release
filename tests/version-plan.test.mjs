import test from 'node:test'
import assert from 'node:assert/strict'
import { chooseTargetVersion } from '../scripts/lib/version-plan.mjs'

const commits = [{ subject: 'fix: bug' }]

test('explicit version wins', () => {
  const result = chooseTargetVersion({
    current: '0.1.0',
    latestNpm: '0.1.0',
    publishedVersions: ['0.1.0'],
    versionArg: '0.2.0',
    baselineTag: 'v0.1.0',
    commits,
  })
  assert.equal(result.targetVersion, '0.2.0')
})

test('infers patch / minor / major from commits since the baseline tag', () => {
  assert.equal(
    chooseTargetVersion({ current: '0.1.0', latestNpm: '0.1.0', publishedVersions: ['0.1.0'], baselineTag: 'v0.1.0', commits: [{ subject: 'fix: bug' }] }).targetVersion,
    '0.1.1',
  )
  assert.equal(
    chooseTargetVersion({ current: '0.1.0', latestNpm: '0.1.0', publishedVersions: ['0.1.0'], baselineTag: 'v0.1.0', commits: [{ subject: 'feat: new thing' }] }).targetVersion,
    '0.2.0',
  )
  assert.equal(
    chooseTargetVersion({ current: '1.2.0', latestNpm: '1.2.0', publishedVersions: ['1.2.0'], baselineTag: 'v1.2.0', commits: [{ subject: 'feat!: break' }] }).targetVersion,
    '2.0.0',
  )
})

test('uses package.json version when it is already ahead of npm', () => {
  const result = chooseTargetVersion({
    current: '0.2.0',
    latestNpm: '0.1.0',
    publishedVersions: ['0.1.0'],
    baselineTag: 'v0.1.0',
    commits: [],
  })
  assert.equal(result.targetVersion, '0.2.0')
  assert.match(result.reason, /已高于 npm 最新版/)
})

test('rejects ambiguous or invalid releases', () => {
  assert.throws(
    () => chooseTargetVersion({ current: '0.1.0', latestNpm: '0.1.0', publishedVersions: ['0.1.0'], baselineTag: null, commits }),
    (error) => error.code === 'NO_BASELINE_TAG',
  )
  assert.throws(
    () => chooseTargetVersion({ current: '0.1.0', latestNpm: '0.1.0', publishedVersions: ['0.1.0'], baselineTag: 'v0.1.0', commits: [] }),
    (error) => error.code === 'NO_NEW_COMMITS',
  )
  assert.throws(
    () => chooseTargetVersion({ current: '0.1.0', latestNpm: '0.1.0', publishedVersions: ['0.1.0'], versionArg: '0.1.0' }),
    (error) => error.code === 'VERSION_NOT_GREATER',
  )
  assert.throws(
    () => chooseTargetVersion({ current: '0.2.0', latestNpm: '0.1.0', publishedVersions: ['0.1.0'], versionArg: '0.1.5' }),
    (error) => error.code === 'VERSION_BEHIND',
  )
})

test('bumpArg uses the higher of package.json and npm latest as baseline', () => {
  const result = chooseTargetVersion({
    current: '0.1.0',
    latestNpm: '0.2.0',
    publishedVersions: ['0.1.0', '0.2.0'],
    bumpArg: 'minor',
  })
  assert.equal(result.targetVersion, '0.3.0')
})
