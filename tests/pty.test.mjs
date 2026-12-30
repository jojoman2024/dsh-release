import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { runInteractiveNpm, stripAnsi, loadNodePty } from '../scripts/lib/pty-npm.mjs'

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('stripAnsi removes terminal control sequences', () => {
  assert.equal(stripAnsi('\x1b[?25l\x1b[1;32mhello\x1b[0m\r\n'), 'hello\n')
  assert.equal(stripAnsi('plain'), 'plain')
})

test('runInteractiveNpm drives the bundled npm 12 in a pseudo-terminal', async (t) => {
  if (!(await loadNodePty())) {
    t.skip('node-pty 不可用（请在 skill 目录 npm install）')
    return
  }
  const result = await runInteractiveNpm({
    args: ['--version'],
    cwd: skillRoot,
    timeoutMs: 30_000,
    onOutput: () => {},
    openAuth: false,
    label: 'npm --version',
  })
  assert.equal(result.exitCode, 0)
  assert.match(result.output, /12\.\d+\.\d+/)
})
