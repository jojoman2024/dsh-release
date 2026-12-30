#!/usr/bin/env node
/**
 * Link this skill repo into the user-level DSH skills root so every project and
 * later session can use `/release`. Defaults to `<DSH_HOME>/skills/release`.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
const target = path.join(dshHome, 'skills', 'release')
const symlinkType = process.platform === 'win32' ? 'junction' : 'dir'

if (!fs.existsSync(path.join(skillRoot, 'SKILL.md'))) {
  console.error(`SKILL.md 不存在：${skillRoot}`)
  process.exit(1)
}

fs.mkdirSync(path.dirname(target), { recursive: true })

if (fs.existsSync(target) || isLink(target)) {
  let same = false
  try {
    same = fs.realpathSync(target) === fs.realpathSync(skillRoot)
  } catch {
    same = false
  }
  if (same) {
    console.log(`release skill 已链接：${target} -> ${skillRoot}`)
    checkDeps()
    process.exit(0)
  }
  console.error(`目标已存在且不是指向本仓库的链接：${target}`)
  console.error('请先确认并移除它（或改名），再重新运行 npm run install-skill。')
  process.exit(1)
}

fs.symlinkSync(skillRoot, target, symlinkType)
console.log(`已安装 release skill：${target} -> ${skillRoot}`)
checkDeps()

function isLink(file) {
  try {
    return fs.lstatSync(file).isSymbolicLink()
  } catch {
    return false
  }
}

function checkDeps() {
  const npmCli = path.join(skillRoot, 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const pty = path.join(skillRoot, 'node_modules', 'node-pty')
  if (!fs.existsSync(npmCli) || !fs.existsSync(pty)) {
    console.log('提示：尚未安装依赖；在 skill 目录执行 npm install 后，首次 WebAuthn 自动流程才可用。')
  }
}
