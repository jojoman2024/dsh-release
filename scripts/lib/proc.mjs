import { spawnSync } from 'cross-spawn'
import { SkillError } from './errors.mjs'

/** Run a command synchronously and capture stdout/stderr without throwing. */
export function run(command, args = [], options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  })
  return {
    ok: result.status === 0,
    status: result.status ?? (result.error ? 1 : 0),
    stdout: String(result.stdout ?? ''),
    stderr: String(result.stderr ?? ''),
    error: result.error,
    command,
    args,
  }
}

/** Run a command and throw a compact, actionable error on a non-zero exit. */
export function runOrThrow(command, args = [], options = {}) {
  const result = run(command, args, options)
  if (!result.ok) {
    const detail = [result.stderr.trim(), result.stdout.trim()].filter(Boolean).join('\n')
    const error = new SkillError(
      'COMMAND_FAILED',
      `${command} ${args.join(' ')} 失败（exit ${result.status}）${detail ? `：\n${truncate(detail, 1500)}` : ''}`,
      { command, args, status: result.status, stdout: result.stdout, stderr: result.stderr },
    )
    throw error
  }
  return result
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function retryAsync(fn, { attempts = 3, delayMs = 2000, onRetry } = {}) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn(attempt)
    } catch (error) {
      lastError = error
      if (attempt >= attempts) break
      if (onRetry) onRetry(attempt, error)
      await sleep(delayMs)
    }
  }
  throw lastError
}

export function truncate(text, max = 1500) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max)}…（已截断）`
}
