import fs from 'node:fs'
import path from 'node:path'
import { SkillError } from './errors.mjs'
import { isVersion, normalizeVersion } from './semver.mjs'

const PACKAGE_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/
const PUBLISH_REGISTRY = 'https://registry.npmjs.org/'

export function readPackage(repo) {
  const file = path.join(repo, 'package.json')
  if (!fs.existsSync(file)) {
    throw new SkillError('NO_PACKAGE_JSON', `找不到 package.json：${file}`)
  }
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new SkillError('INVALID_PACKAGE_JSON', `package.json 不是合法 JSON：${error instanceof Error ? error.message : error}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SkillError('INVALID_PACKAGE_JSON', 'package.json 顶层必须是对象')
  }
  return parsed
}

export function writePackage(repo, pkg) {
  fs.writeFileSync(path.join(repo, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
}

export function hasDependencies(pkg) {
  for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    if (pkg?.[key] && Object.keys(pkg[key]).length > 0) return true
  }
  return false
}

export function isDshPlugin(pkg) {
  return Boolean(pkg?.dsh && typeof pkg.dsh === 'object')
}

export function validatePackageBasics(pkg) {
  if (!pkg.name || typeof pkg.name !== 'string') {
    throw new SkillError('INVALID_PACKAGE_NAME', 'package.json 缺少 name')
  }
  if (!PACKAGE_NAME_RE.test(pkg.name)) {
    throw new SkillError('INVALID_PACKAGE_NAME', `npm 包名不合法（需小写，可带 @scope/）：${pkg.name}`)
  }
  if (!isVersion(pkg.version)) {
    throw new SkillError('INVALID_VERSION', `package.json 的 version 不是合法 semver：${pkg.version}`)
  }
}

/**
 * Compute the package.json changes needed before the first npm publish.
 * Pure calculation; caller writes the result.
 */
export function preparePublishMetadata({ pkg, owner, repoName, license = null }) {
  const next = structuredClone(pkg)
  const changes = []
  const warnings = []

  if (next.private === true) {
    delete next.private
    changes.push('移除 private:true')
  }

  if (license) {
    if (next.license !== license) {
      next.license = license
      changes.push(`license → ${license}`)
    }
  } else if (!next.license) {
    throw new SkillError(
      'LICENSE_REQUIRED',
      'package.json 缺少 license。请先补上 license，或加 --license MIT 让我一并写入（并生成 LICENSE 文件）。',
    )
  }

  const repoUrl = `https://github.com/${owner}/${repoName}`
  const repository = { type: 'git', url: `git+${repoUrl}.git` }
  if (JSON.stringify(next.repository) !== JSON.stringify(repository)) {
    next.repository = repository
    changes.push('repository')
  }
  if (next.homepage !== `${repoUrl}#readme`) {
    next.homepage = `${repoUrl}#readme`
    changes.push('homepage')
  }
  if (next.bugs?.url !== `${repoUrl}/issues`) {
    next.bugs = { url: `${repoUrl}/issues` }
    changes.push('bugs')
  }

  const publishConfig = { ...(next.publishConfig ?? {}) }
  if (publishConfig.registry && publishConfig.registry !== PUBLISH_REGISTRY) {
    throw new SkillError(
      'REGISTRY_MISMATCH',
      `package.json 的 publishConfig.registry 是 ${publishConfig.registry}，不是 npmjs（${PUBLISH_REGISTRY}）；本 skill 只处理 npmjs 发布。`,
    )
  }
  if (publishConfig.registry !== PUBLISH_REGISTRY) {
    publishConfig.registry = PUBLISH_REGISTRY
    changes.push(`publishConfig.registry → ${PUBLISH_REGISTRY}`)
  }
  if (publishConfig.access !== 'public') {
    publishConfig.access = 'public'
    changes.push('publishConfig.access → public')
  }
  next.publishConfig = publishConfig

  if (!next.files) warnings.push('package.json 没有 files 字段：npm 会按默认规则打包，请确认发布包内容符合预期')
  if (!next.scripts?.prepublishOnly) warnings.push('package.json 没有 prepublishOnly：发布前不会自动跑测试/构建')

  return { pkg: next, changes, warnings }
}

export function ensureMitLicense(repo, owner) {
  const file = path.join(repo, 'LICENSE')
  if (fs.existsSync(file)) return false
  const year = new Date().getFullYear()
  const text = `MIT License

Copyright (c) ${year} ${owner}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`
  fs.writeFileSync(file, text, 'utf8')
  return true
}

function updateJsonVersion(file, version) {
  if (!fs.existsSync(file)) return false
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    let touched = false
    if (parsed.version !== version) {
      parsed.version = version
      touched = true
    }
    if (parsed.packages && typeof parsed.packages === 'object' && parsed.packages['']) {
      if (parsed.packages[''].version !== version) {
        parsed.packages[''].version = version
        touched = true
      }
    }
    if (touched) fs.writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
    return touched
  } catch {
    return false
  }
}

/** Update package.json (and package-lock/npm-shrinkwrap when present) to a new version. */
export function updateVersionFiles(repo, targetVersion) {
  const normalized = normalizeVersion(targetVersion)
  if (!normalized) throw new SkillError('INVALID_VERSION', `不是有效版本号：${targetVersion}`)
  const pkg = readPackage(repo)
  pkg.version = normalized
  writePackage(repo, pkg)
  const changed = ['package.json']
  for (const lockName of ['package-lock.json', 'npm-shrinkwrap.json']) {
    const lockFile = path.join(repo, lockName)
    if (updateJsonVersion(lockFile, normalized)) changed.push(lockName)
  }
  return changed
}
