import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { buildReleasePlan, performRelease } from '../scripts/lib/release-core.mjs'
import { readPackage } from '../scripts/lib/package.mjs'
import { tempDir, initRepo, commitAll, git, fakeDoc, write } from './helpers.mjs'

function fixtureRepo(t) {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  initRepo(dir, { name: 'fixture-pkg', version: '0.1.0' })
  git(dir, ['tag', 'v0.1.0'])
  return dir
}

test('auto-infers minor from a feat commit since the last tag', (t) => {
  const dir = fixtureRepo(t)
  write(path.join(dir, 'feature.js'), 'export const feature = true\n')
  commitAll(dir, 'feat: add release automation')
  const plan = buildReleasePlan({ repoRoot: dir, pkg: readPackage(dir), doc: fakeDoc('fixture-pkg', ['0.1.0']) })
  assert.equal(plan.targetVersion, '0.2.0')
  assert.equal(plan.previousTag, 'v0.1.0')
  assert.equal(plan.commits.length, 1)
  assert.match(plan.notes, /add release automation/)
})

test('explicit version and user notes override inference', (t) => {
  const dir = fixtureRepo(t)
  write(path.join(dir, 'fix.js'), 'export const fix = true\n')
  commitAll(dir, 'fix: something')
  const plan = buildReleasePlan({
    repoRoot: dir,
    pkg: readPackage(dir),
    doc: fakeDoc('fixture-pkg', ['0.1.0']),
    versionArg: '1.0.0',
    notesArg: '自定义 Release 说明',
  })
  assert.equal(plan.targetVersion, '1.0.0')
  assert.equal(plan.notes, '自定义 Release 说明')
})

test('uses package.json version when already bumped ahead of npm', (t) => {
  const dir = fixtureRepo(t)
  const pkg = readPackage(dir)
  pkg.version = '0.3.0'
  write(path.join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
  commitAll(dir, 'chore: bump version')
  const plan = buildReleasePlan({ repoRoot: dir, pkg: readPackage(dir), doc: fakeDoc('fixture-pkg', ['0.1.0']) })
  assert.equal(plan.targetVersion, '0.3.0')
})

test('errors when there are no new commits or no baseline tag', (t) => {
  const dir = fixtureRepo(t)
  assert.throws(
    () => buildReleasePlan({ repoRoot: dir, pkg: readPackage(dir), doc: fakeDoc('fixture-pkg', ['0.1.0']) }),
    (error) => error.code === 'NO_NEW_COMMITS',
  )
  git(dir, ['tag', '-d', 'v0.1.0'])
  write(path.join(dir, 'x.js'), 'export const x = 1\n')
  commitAll(dir, 'fix: x')
  assert.throws(
    () => buildReleasePlan({ repoRoot: dir, pkg: readPackage(dir), doc: fakeDoc('fixture-pkg', ['0.1.0']) }),
    (error) => error.code === 'NO_BASELINE_TAG',
  )
})

test('performRelease --dry-run validates the repo without mutating it', async (t) => {
  const dir = fixtureRepo(t)
  git(dir, ['remote', 'add', 'origin', 'https://github.com/owner/fixture-pkg.git'])
  write(path.join(dir, '.github', 'workflows', 'publish.yml'), [
    'on:',
    '  release:',
    '    types: [published]',
    'permissions:',
    '  id-token: write',
    'jobs:',
    '  npm:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: npm publish',
    '',
  ].join('\n'))
  const headBefore = commitAll(dir, 'ci: add publish workflow')
  const plan = buildReleasePlan({
    repoRoot: dir,
    pkg: readPackage(dir),
    doc: fakeDoc('fixture-pkg', ['0.1.0']),
    versionArg: '0.2.0',
  })
  const result = await performRelease({ repoRoot: dir, plan, dryRun: true, say: () => {} })
  assert.equal(result.dryRun, true)
  assert.equal(result.toVersion, '0.2.0')
  assert.equal(git(dir, ['rev-parse', 'HEAD']), headBefore)
  assert.equal(git(dir, ['status', '--porcelain']), '')
  assert.equal(readPackage(dir).version, '0.1.0')
})
