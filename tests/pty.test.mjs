import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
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

test('pty-npm CLI exits cleanly after a PTY command (receipt is returned)', () => {
  const result = spawnSync(process.execPath, [path.join(skillRoot, 'scripts', 'pty-npm.mjs'), '--', '--version'], {
    cwd: skillRoot,
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.equal(result.error, undefined, `process error: ${result.error?.message}`)
  assert.equal(result.status, 0)
  assert.match(result.stdout, /12\.\d+\.\d+/)
  assert.match(result.stdout, /npm 命令完成/)
})
