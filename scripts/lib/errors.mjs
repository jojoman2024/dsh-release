export class SkillError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'SkillError'
    this.code = code
    this.details = details
  }
}

export function fail(code, message, details) {
  throw new SkillError(code, message, details)
}

export function errorInfo(error) {
  if (error instanceof SkillError) {
    return { code: error.code, message: error.message, details: error.details ?? {} }
  }
  return {
    code: error?.code && typeof error.code === 'string' ? error.code : 'UNEXPECTED_ERROR',
    message: error instanceof Error ? error.message : String(error),
    details: {},
  }
}
