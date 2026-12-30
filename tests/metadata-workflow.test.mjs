import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  preparePublishMetadata,
  ensureMitLicense,
  updateVersionFiles,
} from '../scripts/lib/package.mjs'
import {
  detectPackageManager,
  renderPublishWorkflow,
  findPublishWorkflows,
} from '../scripts/lib/workflow.mjs'
import { runtimeTargets } from '../scripts/lib/pack.mjs'
import { parseGitHubRemote } from '../scripts/lib/git.mjs'
import { tempDir, writeJson, write } from './helpers.mjs'

test('preparePublishMetadata fills npm publishing fields', () => {
  const pkg = {
    name: 'fixture-pkg',
    version: '0.1.0',
    private: true,
    license: 'MIT',
    description: 'fixture',
  }
  const { pkg: next, changes, warnings } = preparePublishMetadata({
    pkg,
    owner: 'jojoman2024',
    repoName: 'fixture-pkg',
  })
  assert.equal(next.private, undefined)
  assert.equal(next.publishConfig.registry, 'https://registry.npmjs.org/')
  assert.equal(next.publishConfig.access, 'public')
  assert.equal(next.repository.url, 'git+https://github.com/jojoman2024/fixture-pkg.git')
  assert.equal(next.homepage, 'https://github.com/jojoman2024/fixture-pkg#readme')
  assert.equal(next.bugs.url, 'https://github.com/jojoman2024/fixture-pkg/issues')
  assert.ok(changes.includes('移除 private:true'))
  assert.ok(warnings.some((warning) => warning.includes('files')))
  assert.ok(warnings.some((warning) => warning.includes('prepublishOnly')))
  assert.equal(pkg.private, true, 'input object is not mutated')
})

test('preparePublishMetadata requires a license unless --license is supplied', () => {
  assert.throws(
    () => preparePublishMetadata({ pkg: { name: 'a', version: '0.1.0' }, owner: 'u', repoName: 'r' }),
    (error) => error.code === 'LICENSE_REQUIRED',
  )
  const { pkg: next } = preparePublishMetadata({
    pkg: { name: 'a', version: '0.1.0' },
    owner: 'u',
    repoName: 'r',
    license: 'MIT',
  })
  assert.equal(next.license, 'MIT')
})

test('preparePublishMetadata refuses a non-npmjs registry', () => {
  assert.throws(
    () => preparePublishMetadata({
      pkg: { name: 'a', version: '0.1.0', license: 'MIT', publishConfig: { registry: 'https://example.test/' } },
      owner: 'u',
      repoName: 'r',
    }),
    (error) => error.code === 'REGISTRY_MISMATCH',
  )
})

test('ensureMitLicense creates MIT LICENSE only when missing', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  assert.equal(ensureMitLicense(dir, 'jojoman2024'), true)
  assert.match(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8'), /MIT License/)
  assert.equal(ensureMitLicense(dir, 'jojoman2024'), false)
})

test('updateVersionFiles updates package.json and package-lock.json', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeJson(path.join(dir, 'package.json'), { name: 'fixture', version: '0.1.0' })
  writeJson(path.join(dir, 'package-lock.json'), { name: 'fixture', version: '0.1.0', lockfileVersion: 3, packages: { '': { name: 'fixture', version: '0.1.0' } } })
  const changed = updateVersionFiles(dir, '0.2.0')
  assert.deepEqual(changed.sort(), ['package-lock.json', 'package.json'])
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version, '0.2.0')
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'))
  assert.equal(lock.version, '0.2.0')
  assert.equal(lock.packages[''].version, '0.2.0')
})

test('renderPublishWorkflow: npm project without dependencies', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const pkg = { name: 'fixture-pkg', version: '0.1.0', scripts: { test: 'node -e "process.exit(0)"' } }
  writeJson(path.join(dir, 'package.json'), pkg)
  const manager = detectPackageManager(dir, pkg)
  assert.deepEqual(manager, { name: 'npm', install: 'none' })
  const workflow = renderPublishWorkflow({ packageName: pkg.name, packageManager: manager, pkg })
  assert.match(workflow, /node-version: 24/)
  assert.match(workflow, /id-token: write/)
  assert.doesNotMatch(workflow, /registry-url\s*:/)
  assert.match(workflow, /npm view "fixture-pkg@\$pkg" version/)
  assert.match(workflow, /npm publish/)
  assert.match(workflow, /npm test/)
  assert.doesNotMatch(workflow, /__PACKAGE_NAME__|__INSTALL_STEPS__/)
})

test('renderPublishWorkflow: npm lockfile and pnpm lockfile install steps', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  write(path.join(dir, 'package-lock.json'), '{}\n')
  const npmWorkflow = renderPublishWorkflow({
    packageName: 'fixture-pkg',
    packageManager: detectPackageManager(dir, { name: 'fixture-pkg', version: '0.1.0' }),
    pkg: { name: 'fixture-pkg', version: '0.1.0' },
  })
  assert.match(npmWorkflow, /npm ci/)

  const pnpmDir = tempDir()
  t.after(() => fs.rmSync(pnpmDir, { recursive: true, force: true }))
  write(path.join(pnpmDir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
  const pkg = { name: 'fixture-pkg', version: '0.1.0', packageManager: 'pnpm@11.2.0' }
  const manager = detectPackageManager(pnpmDir, pkg)
  assert.deepEqual(manager, { name: 'pnpm', pnpmVersion: '11.2.0' })
  const pnpmWorkflow = renderPublishWorkflow({ packageName: pkg.name, packageManager: manager, pkg })
  assert.match(pnpmWorkflow, /pnpm\/action-setup@v6/)
  assert.match(pnpmWorkflow, /version: 11\.2\.0/)
  assert.match(pnpmWorkflow, /pnpm install --frozen-lockfile/)
})

test('renderPublishWorkflow: yarn is refused', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  write(path.join(dir, 'yarn.lock'), '# yarn\n')
  const pkg = { name: 'fixture-pkg', version: '0.1.0' }
  assert.throws(
    () => renderPublishWorkflow({ packageName: pkg.name, packageManager: detectPackageManager(dir, pkg), pkg }),
    (error) => error.code === 'UNSUPPORTED_PACKAGE_MANAGER',
  )
})

test('findPublishWorkflows detects release + npm publish workflows', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  write(path.join(dir, '.github', 'workflows', 'publish.yml'), 'on:\n  release:\n    types: [published]\npermissions:\n  id-token: write\nrun: npm publish\n')
  write(path.join(dir, '.github', 'workflows', 'test.yml'), 'on: push\nrun: npm test\n')
  const found = findPublishWorkflows(dir)
  assert.equal(found.length, 1)
  assert.equal(found[0].file, 'publish.yml')
  assert.equal(found[0].hasReleaseTrigger, true)
  assert.equal(found[0].hasNpmPublish, true)
  assert.equal(found[0].hasIdToken, true)
})

test('runtimeTargets collects main/exports/bin/dsh patch and skips globs', () => {
  const targets = runtimeTargets({
    main: './index.js',
    exports: {
      '.': { import: './index.js' },
      './client': './lib/client.js',
      './locale/*': './locale/*.json',
      './package.json': './package.json',
    },
    bin: { tool: './bin/tool.js' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  })
  assert.deepEqual(targets, ['bin/tool.js', 'cordis.patch.yml', 'index.js', 'lib/client.js'].sort())
})

test('parseGitHubRemote handles https and ssh remotes', () => {
  assert.deepEqual(parseGitHubRemote('https://github.com/jojoman2024/dsh-release.git'), {
    owner: 'jojoman2024',
    repo: 'dsh-release',
    fullName: 'jojoman2024/dsh-release',
    httpsUrl: 'https://github.com/jojoman2024/dsh-release',
    gitUrl: 'https://github.com/jojoman2024/dsh-release.git',
  })
  assert.equal(parseGitHubRemote('git@github.com:jojoman2024/dsh-release.git').fullName, 'jojoman2024/dsh-release')
  assert.equal(parseGitHubRemote('https://gitlab.com/foo/bar.git'), null)
})
