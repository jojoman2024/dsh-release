import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from './proc.mjs'
import { SkillError } from './errors.mjs'

const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export function stripAnsi(text) {
  return String(text ?? '')
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '')
}

export function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      run('powershell', ['-NoProfile', '-Command', `Start-Process '${String(url).replace(/'/g, "''")}'`])
    } else if (process.platform === 'darwin') {
      run('open', [url])
    } else {
      run('xdg-open', [url])
    }
  } catch {
    // The URL is also printed for the user to open manually.
  }
}

export function resolveNpmCli() {
  const local = path.join(SKILL_ROOT, 'node_modules', 'npm', 'bin', 'npm-cli.js')
  return fs.existsSync(local) ? local : null
}

export async function loadNodePty() {
  try {
    return await import('node-pty')
  } catch {
    return null
  }
}

/**
 * Run npm in a real pseudo-terminal and handle the browser WebAuthn flow for
 * security-key accounts: detect the auth URL, open it in the browser, and let
 * npm's done-poller finish after the user touches the security key.
 */
export async function runInteractiveNpm({
  args = [],
  cwd = process.cwd(),
  timeoutMs = 10 * 60_000,
  onOutput,
  onAuthUrl,
  openAuth = true,
  label = 'npm',
} = {}) {
  const pty = await loadNodePty()
  if (!pty || typeof pty.spawn !== 'function') {
    throw new SkillError(
      'PTY_UNAVAILABLE',
      '缺少 node-pty（或 node-pty 加载失败），无法自动打开浏览器做安全密钥验证。请在 skill 目录执行 npm install 后重试；或让用户在可见终端里手动运行 npm 命令。',
    )
  }
  const npmCli = resolveNpmCli()
  if (!npmCli) {
    throw new SkillError(
      'NPM_CLI_MISSING',
      '缺少 skill 依赖里的 npm 12（node_modules/npm/bin/npm-cli.js）。请在 skill 目录执行 npm install 后重试。',
    )
  }

  let output = ''
  let authUrl = null
  let authHandled = false
  let timedOut = false

  const term = pty.spawn(process.execPath, [npmCli, ...args], {
    name: 'xterm-color',
    cols: 160,
    rows: 50,
    cwd,
    env: { ...process.env, npm_config_color: 'false', NO_COLOR: '1' },
  })

  const timer = setTimeout(() => {
    timedOut = true
    try {
      term.kill()
    } catch {
      // already gone
    }
  }, timeoutMs)

  term.onData((chunk) => {
    output += chunk
    const clean = stripAnsi(chunk)
    if (onOutput) onOutput(clean)
    else process.stdout.write(clean)

    if (!authUrl) {
      const match = output.match(/https:\/\/www\.npmjs\.com\/auth\/cli\/[A-Za-z0-9-]+/)
      if (match) {
        authUrl = match[0]
        if (onAuthUrl) onAuthUrl(authUrl)
        process.stdout.write(`\n[NPM_AUTH_URL] ${authUrl}\n请在打开的浏览器中完成安全密钥验证（无需在终端按 Enter）。\n`)
        if (openAuth) openBrowser(authUrl)
      }
    }
    if (!authHandled && authUrl) authHandled = true
  })

  const exit = await new Promise((resolve) => {
    term.onExit(({ exitCode, signal }) => resolve({ exitCode, signal }))
  })
  clearTimeout(timer)

  if (timedOut) {
    throw new SkillError('PTY_TIMEOUT', `${label} 等待安全密钥验证超时（${Math.round(timeoutMs / 1000)}s）`)
  }
  if (exit.exitCode !== 0) {
    const tail = stripAnsi(output).trim().split(/\r?\n/).slice(-12).join('\n')
    throw new SkillError('NPM_COMMAND_FAILED', `${label} 失败（exit ${exit.exitCode}）：\n${tail}`, { args, exitCode: exit.exitCode })
  }
  return { exitCode: exit.exitCode, authUrl, output: stripAnsi(output) }
}
