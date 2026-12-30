#!/usr/bin/env node
/**
 * Manual helper: run an npm command in a pseudo-terminal with browser WebAuthn.
 * Usage: node scripts/pty-npm.mjs --cwd <project> -- publish --access public
 */
import path from 'node:path'
import { parseArgs } from './lib/args.mjs'
import { runInteractiveNpm } from './lib/pty-npm.mjs'
import { errorInfo } from './lib/errors.mjs'

const { flags, positional } = parseArgs(process.argv.slice(2))
const cwd = path.resolve(flags.cwd || process.cwd())
const args = positional
if (args.length === 0) {
  console.error('用法：node scripts/pty-npm.mjs [--cwd <目录>] -- <npm 参数...>')
  process.exit(2)
}
try {
  await runInteractiveNpm({ args, cwd, label: `npm ${args.join(' ')}` })
  console.log('npm 命令完成')
  process.exit(0)
} catch (error) {
  const info = errorInfo(error)
  console.error(`ERROR [${info.code}] ${info.message}`)
  process.exit(1)
}
