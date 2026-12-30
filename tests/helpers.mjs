import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

export function tempDir(prefix = 'dsh-release-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, 'utf8')
}

export function writeJson(file, value) {
  write(file, `${JSON.stringify(value, null, 2)}\n`)
}

export function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败：${result.stderr || result.stdout}`)
  }
  return result.stdout.trim()
}

export function initRepo(dir, { name = 'fixture-pkg', version = '0.1.0' } = {}) {
  writeJson(path.join(dir, 'package.json'), {
    name,
    version,
    description: 'fixture',
    license: 'MIT',
    main: 'index.js',
    scripts: { test: 'node -e "process.exit(0)"' },
  })
  write(path.join(dir, 'index.js'), 'export const value = 1\n')
  write(path.join(dir, 'README.md'), '# fixture\n')
  write(path.join(dir, 'LICENSE'), 'MIT\n')
  git(dir, ['init', '-b', 'main'])
  git(dir, ['config', 'user.name', 'Fixture'])
  git(dir, ['config', 'user.email', 'fixture@example.com'])
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-m', 'chore: initial commit'])
}

export function commitAll(dir, message) {
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-m', message])
  return git(dir, ['rev-parse', 'HEAD'])
}

export function fakeDoc(name, versions = ['0.1.0']) {
  return {
    name,
    'dist-tags': { latest: versions.at(-1) },
    maintainers: [{ name: 'jojoman2024' }],
    versions: Object.fromEntries(
      versions.map((version) => [
        version,
        {
          name,
          version,
          dist: { shasum: 'deadbeef', tarball: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz` },
          _npmUser: { name: 'jojoman2024' },
        },
      ]),
    ),
  }
}
