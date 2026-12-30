import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SkillError } from './errors.mjs'
import { hasDependencies } from './package.mjs'

const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const TEMPLATE_FILE = path.join(SKILL_ROOT, 'assets', 'publish.workflow.yml')

export function detectPackageManager(repo, pkg) {
  const exists = (name) => fs.existsSync(path.join(repo, name))
  if (exists('pnpm-lock.yaml')) {
    const match = String(pkg?.packageManager ?? '').match(/^pnpm@([\d.]+)/)
    return { name: 'pnpm', pnpmVersion: match?.[1] ?? '11' }
  }
  if (exists('yarn.lock')) return { name: 'yarn' }
  if (exists('package-lock.json') || exists('npm-shrinkwrap.json')) return { name: 'npm', install: 'ci' }
  return { name: 'npm', install: hasDependencies(pkg) ? 'install' : 'none' }
}

export function installSteps(packageManager, pkg) {
  if (packageManager.name === 'pnpm') {
    return [
      '      - uses: pnpm/action-setup@v6',
      '        with:',
      `          version: ${packageManager.pnpmVersion}`,
      '      - name: 安装依赖',
      '        run: pnpm install --frozen-lockfile',
    ].join('\n')
  }
  if (packageManager.name === 'yarn') {
    throw new SkillError(
      'UNSUPPORTED_PACKAGE_MANAGER',
      '检测到 yarn.lock：当前发布 workflow 模板只支持 npm / pnpm。请先确认 yarn 的安装步骤，或改用 npm/pnpm 的 lockfile。',
    )
  }
  if (packageManager.install === 'ci') {
    return ['      - name: 安装依赖', '        run: npm ci'].join('\n')
  }
  if (packageManager.install === 'install') {
    return ['      - name: 安装依赖', '        run: npm install --no-audit --no-fund'].join('\n')
  }
  return '      # 没有 lockfile 且没有依赖：无需安装依赖'
}

export function renderPublishWorkflow({ packageName, packageManager, pkg }) {
  const template = fs.readFileSync(TEMPLATE_FILE, 'utf8')
  if (!template.includes('__PACKAGE_NAME__') || !template.includes('__INSTALL_STEPS__')) {
    throw new SkillError('WORKFLOW_TEMPLATE_INVALID', 'publish.workflow.yml 模板缺少占位符')
  }
  return template
    .replaceAll('__PACKAGE_NAME__', packageName)
    .replaceAll('__INSTALL_STEPS__', installSteps(packageManager, pkg))
}

export function findPublishWorkflows(repo) {
  const dir = path.join(repo, '.github', 'workflows')
  if (!fs.existsSync(dir)) return []
  const files = fs.readdirSync(dir).filter((name) => /\.(ya?ml)$/i.test(name))
  const found = []
  for (const name of files) {
    const content = fs.readFileSync(path.join(dir, name), 'utf8')
    const hasReleaseTrigger = /\brelease\s*:/.test(content) && /\bpublished\b/.test(content)
    const hasNpmPublish = /\bnpm publish\b/.test(content)
    const hasIdToken = /id-token\s*:\s*write/.test(content)
    if (hasReleaseTrigger && hasNpmPublish) {
      found.push({ file: name, content, hasReleaseTrigger, hasNpmPublish, hasIdToken })
    }
  }
  return found
}

/** Pick the workflow to watch; prefer publish.yml, otherwise the first matching one. */
export function resolveWorkflow(repo) {
  const found = findPublishWorkflows(repo)
  const preferred = found.find((item) => item.file === 'publish.yml') ?? found[0] ?? null
  return { workflows: found, preferred }
}
