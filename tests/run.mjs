#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const testsDir = path.dirname(fileURLToPath(import.meta.url))
const files = fs
  .readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => path.join(testsDir, name))

if (files.length === 0) {
  console.error('没有找到 *.test.mjs')
  process.exit(1)
}
const result = spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-timeout=60000', ...files], { stdio: 'inherit' })
process.exit(result.status ?? 1)
