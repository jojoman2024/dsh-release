import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { checkPack, normalizePackResult } from '../scripts/lib/pack.mjs'
import { tempDir, writeJson, write } from './helpers.mjs'

test('normalizePackResult accepts npm 10 array and npm 12 object shapes', () => {
  const file = { path: 'index.js', size: 10 }
  const entry = { name: 'x', version: '0.1.0', files: [file], shasum: 'abc', size: 1 }
  assert.deepEqual(normalizePackResult(JSON.stringify([entry])), entry)
  assert.deepEqual(normalizePackResult(JSON.stringify({ x: entry })), entry)
})

test('checkPack reports required runtime entries and passes on a complete fixture', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const pkg = {
    name: 'fixture-pack-pkg',
    version: '0.1.0',
    license: 'MIT',
    main: 'index.js',
    exports: { '.': './index.js', './client': './lib/client.js' },
    files: ['index.js', 'lib', 'README.md', 'LICENSE'],
  }
  writeJson(path.join(dir, 'package.json'), pkg)
  write(path.join(dir, 'index.js'), 'export const value = 1\n')
  write(path.join(dir, 'lib', 'client.js'), 'export const client = 1\n')
  write(path.join(dir, 'README.md'), '# fixture\n')
  write(path.join(dir, 'LICENSE'), 'MIT\n')
  const result = checkPack(dir, pkg)
  assert.equal(result.ok, true)
  assert.deepEqual(result.missing, [])
  assert.equal(result.entries.has('index.js'), true)
  assert.equal(result.entries.has('lib/client.js'), true)
  assert.equal(result.hasLicense, true)
})

test('checkPack finds a declared entry that is excluded by files', (t) => {
  const dir = tempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const pkg = {
    name: 'fixture-pack-pkg',
    version: '0.1.0',
    license: 'MIT',
    main: 'index.js',
    exports: { '.': './index.js', './client': './lib/client.js' },
    files: ['index.js', 'README.md', 'LICENSE'],
  }
  writeJson(path.join(dir, 'package.json'), pkg)
  write(path.join(dir, 'index.js'), 'export const value = 1\n')
  write(path.join(dir, 'lib', 'client.js'), 'export const client = 1\n')
  write(path.join(dir, 'README.md'), '# fixture\n')
  write(path.join(dir, 'LICENSE'), 'MIT\n')
  const result = checkPack(dir, pkg)
  assert.equal(result.ok, false)
  assert.deepEqual(result.missing, ['lib/client.js'])
})
