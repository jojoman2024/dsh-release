/**
 * Tiny flag parser for the skill scripts. Supports `--flag`, `--key value`,
 * `--key=value`, and a literal `--` terminator. Unknown flags are left to the
 * caller to validate.
 */
export function parseArgs(argv = []) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--') {
      positional.push(...argv.slice(i + 1))
      break
    }
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const body = arg.slice(2)
    const eq = body.indexOf('=')
    if (eq >= 0) {
      flags[body.slice(0, eq)] = body.slice(eq + 1)
      continue
    }
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags[body] = next
      i++
    } else {
      flags[body] = true
    }
  }
  return { flags, positional }
}

export function boolFlag(value) {
  return value === true || value === 'true' || value === '1'
}
