# dsh-release — 发版 / 发布 GitHub + npm 的 DSH skill

一个按需加载的 DeepSeek Harness skill：把项目发到 GitHub、发布到 npm，或以后**在 GitHub 上发布 Release 自动同步 npm**，并把后续验收一起做好。

它本身只是一份 skill + 一组辅助脚本，不是常驻插件：

- **空闲时**：模型上下文里只多出 skill 目录中的 **name + 一句话描述**（一行）。不注册模型工具、不增加工具 schema、不写系统提示词。
- **触发时**：只加载 `SKILL.md` 这个短路由；再按任务只读 `references/` 里对应的一份协议。
- **机械步骤**：交给 `scripts/` 的脚本，脚本只输出结论/下一步，避免模型每次重拼命令、省 token 也少遗漏。

## Token 占用（实测）

按 DSH 的 4 字符/token 固定启发式估算（会低估 CJK，真实值略高）：

- **空闲**：只有 skill 目录里的一行 `name + description`；description 114 字符，目录条目约 127 字符 ≈ **32 tokens**。不增加工具 schema、不写系统提示词。
- **调用时**：`SKILL.md` 2007 字符 ≈ **502 tokens**；随后只按需读一份协议：`release.md` ≈ 838、`bootstrap.md` ≈ 973、`verify.md` ≈ 337、`troubleshooting.md` ≈ 1653 tokens。脚本内容默认不进上下文，只在出错排查时才需要打开。

## 安装

仓库：<https://github.com/jojoman2024/dsh-release>
npm 包：<https://www.npmjs.com/package/@jojoman2024/dsh-release-skill>

从 npm 安装（全局装后再把 skill 链接进 `~/.dsh/skills/release`）：

```powershell
npm i -g @jojoman2024/dsh-release-skill
dsh-release-install
```

或从仓库安装：

```powershell
git clone https://github.com/jojoman2024/dsh-release
cd dsh-release
npm install                 # 安装 PTY（node-pty）与 skill 依赖的 npm 12；node-pty 为 optional
npm run install-skill       # 创建 <DSH_HOME>/skills/release -> 本仓库（默认 ~/.dsh/skills/release）
```

`install-skill` 在 Windows 上创建目录 junction（其他平台为符号链接）；目标已存在且指向别处时会拒绝覆盖。安装后 DSH 的 skill watcher 会自动发现，无需重启；新会话/后续会看到 `release` skill，并可用 `/release` 显式调用。

前置条件：

- DSH 0.4.x 的技能文件系统已启用（`~/.dsh/skills` 或 `~/.agents/skills` 被扫描；当前 desktop profile 默认如此）。
- Node.js ≥ 22（本机 22.22.2 可用；发布 workflow 自身用 Node 24）。
- `gh` 已登录（`gh auth status`），`npm` 已登录（`npm whoami`）。
- 当前用户拥有要在 npm 发布的账号（或组织权限）；首次 Trusted Publisher 配置需要账号持有者用安全密钥完成一次 WebAuthn。

## 使用

在目标项目里直接说：

- 「把这个项目发版」/「发版 0.2.0」/「同步 npm」→ 日常发版（项目已开通后）。
- 「把这个项目发 GitHub 和 npm」/「首次开通发布」→ 首次开通。
- `/release` → 显式调用 skill。

也可以直接跑脚本（脚本在 skill 目录下，`<skill-dir>` 指本仓库/安装目录）：

```powershell
# 只读检查：模式、阻塞项、版本建议
node <skill-dir>/scripts/preflight.mjs --repo <项目目录> --json

# 日常发版（显式发版=授权）
node <skill-dir>/scripts/release.mjs --repo <项目目录> [--version X.Y.Z] [--notes "说明"]
node <skill-dir>/scripts/release.mjs --repo <项目目录> --dry-run   # 只预览

# 首次开通（用户确认一次后加 --confirm）
node <skill-dir>/scripts/bootstrap.mjs --repo <项目目录> --dry-run
node <skill-dir>/scripts/bootstrap.mjs --repo <项目目录> --confirm [--visibility public] [--license MIT]

# 验收
node <skill-dir>/scripts/verify.mjs --repo <项目目录> --json
```

### 日常发版做什么

1. `preflight` 校验：干净工作区、GitHub/npm 登录、remote、发布 workflow、npm 最新版。
2. 版本号：请求指定则用；否则按上个 `v*` tag 以来的提交推断（breaking→major，`feat`→minor，其余→patch）；`package.json` 已高于 npm 时直接使用。
3. 自动生成 Release 说明（按提交分组；请求里给了 `--notes` 就用给的）。
4. 本地跑 `npm test`（有 test 脚本时）→ 更新 `package.json` 版本并提交 `chore(release): vX` → push（失败自动重试）。
5. `gh release create vX --target <分支>` 创建并**发布** Release。
6. 等 `publish.yml` 的 Actions 成功（OIDC Trusted Publishing，无任何 token）。
7. 等 npm 出现新版本 → 验收发布者/provenance/`gitHead`/本地 pack shasum/tarball 文件 → 本地补打 tag。
8. 汇报 Release / Actions / npm 链接与校验结果。

明确说「发版」即视为授权执行到最终发布；不重复要求确认。只有缺关键信息、异常或一次性选择才问用户。

### 首次开通做什么

新包（npm 上还没有）：

1. 用户确认一次：GitHub 仓库名、npm 包名、可见性（默认 public）、首版版本号。
2. 初始化/确认 Git 仓库与初始提交；补 `.gitignore`（如缺）。
3. 补 `package.json` 发布字段（移除 `private`、`repository`/`homepage`/`bugs`、`publishConfig`）与 `LICENSE`（MIT 且缺失时）；检查 `npm pack` 入口完整。
4. 提交并推送（**此时不含 workflow**）→ 建/连 GitHub 仓库。
5. 本地 `npm publish` 首版（首次 2FA，脚本自动走伪终端 + 浏览器安全密钥）。
6. 创建并发布**首版 GitHub Release**（workflow 尚未进默认分支，所以不会触发重复发布）。
7. `npm trust github` 配置 Trusted Publisher（第二次 2FA）。
8. 验收首版（本地发布无 provenance 属正常）。
9. 提交并推送 `publish.yml`；之后所有版本走 Release → Actions → npm。

已有 npm 包（只缺 workflow / Trusted Publisher）走「补配置 + 发下一版」路径。

### 首次 2FA（安全密钥）

npm 账号如果只绑定了 Security Key（没有验证器 App），没有 6 位 TOTP 码。`scripts/lib/pty-npm.mjs` 使用 `node-pty` 在真实伪终端里运行 skill 自带的 npm 12，检测到 npm 的验证链接后自动打开浏览器并打印 `[NPM_AUTH_URL] ...`；用户按安全密钥/Windows Hello 即可，不需要在终端按 Enter。后续发版走 OIDC，不再需要安全密钥。

## 文件结构

```
SKILL.md                     # 短路由：触发、授权规则、preflight 分流；只读这一份
references/
  bootstrap.md               # 首次开通协议
  release.md                 # 日常发版协议
  verify.md                  # 验收协议
  troubleshooting.md         # 错误码与排障
scripts/
  preflight.mjs              # 只读检查 + 模式判定
  bootstrap.mjs              # 首次开通 / 补配置
  release.mjs                # 日常发版
  verify.mjs                 # 发布验收
  pty-npm.mjs                # 手动在 PTY 里跑 npm（WebAuthn 助手）
  install.mjs                # 安装到用户级技能目录
  lib/                       # 共享实现（semver、notes、git、gh、npm、pack、package、workflow、verify、pty）
assets/publish.workflow.yml  # 通用 publish workflow 模板
tests/                       # node:test 离线测试
```

## 设计要点 / 边界

- **仅 npmjs**：`publishConfig.registry` 必须是 `https://registry.npmjs.org/`；不做私有 registry。
- **包管理器**：模板支持 npm（`package-lock.json`/`npm-shrinkwrap.json`）与 pnpm（`pnpm-lock.yaml`，使用 `pnpm/action-setup`）；`yarn.lock` 会直接停止并询问，不擅自生成不匹配的 workflow。
- **命名**：沿用 `package.json` 的 name；被占用就停下问用户，不自动改名。GitHub 仓库默认由包名推断，可用 `--repo-name` 覆盖。
- **许可证**：`package.json` 没有 license 时停下询问；`--license MIT` 可写入 license 并生成 MIT LICENSE。
- **工作区**：发版要求干净工作区；不把无关改动混进发版提交。GitHub push 重试 3 次（本机常见连接重置）。
- **首版**：Trusted Publisher 要等 npm 包存在后才能配置，所以首版必须本地 WebAuthn 发布；首版 Release 在 workflow 进默认分支前创建，之后 workflow 才接管。
- **不自动做**：不改 `CHANGELOG.md`；不改包名/scope；不自动改 DSH 插件的三处身份（`package.json` name、`cordis.patch.yml` name、客户端 bundle id）；不做 yarn/私有 registry/非 GitHub remote。
- **DSH 插件检查**：`npm pack` 会校验 `main`/`exports`/`bin`/`dsh.bundle.patch` 等入口都在发布包内；验收时若 `package.json` 有 `dsh` 字段，还会额外比对 tarball 内 `lib/client.js` 与本地一致。构建客户端（如 tsdown）仍需项目自己完成并提交构建产物；脚本不会替你 build。
- **不存 token**：首次 2FA 用 WebAuthn，后续用 GitHub Actions OIDC + npm Trusted Publisher；CI 里没有 `NPM_TOKEN` / `NODE_AUTH_TOKEN`。

## 隐私与代理

### 隐私门禁

- 发布前（`preflight` / `bootstrap` / `release`）自动扫描：**已跟踪文件 + 未忽略的未跟踪文件**（`bootstrap` 初始提交与脏工作区会把它们带进公开仓库），命中即拒绝（`PRIVACY_FOUND`）；`preflight` 还会检查最近提交的 Git 历史并在历史命中时警告。
- 规则覆盖：Windows/POSIX 本机用户目录（`C:\Users\<name>`、`/Users/<name>`、`/home/<name>`）、npm/GitHub/API token、私钥头、隧道/中继 URL（`vicp.fun`、`ngrok`、`trycloudflare`、`loca.lt`）、`session-<id>`、`TOKEN=...` 赋值。样本输出会打码，不把命中的密钥回显到日志。
- 当前文件命中时先清理（替换为 `~/.dsh`、`<user>`、`<tunnel-url>` 等），再重跑。历史命中时：`bootstrap` 默认拒绝（`PRIVACY_HISTORY`），需要重写历史；显式 `--allow-history-privacy` 才会放行（默认不建议）。`release` 只警告，不阻断已有公开历史。
- 重写历史（`git filter-repo` / BFG）会改变所有 commit SHA；若包已发 npm，要同时评估 tag、GitHub Release 与 npm `gitHead`/provenance 的关联，不要盲目强推已发布版本。
- 代理地址本身也不要写进仓库：本机代理由 git config 或环境变量/`--proxy` 提供。

### 代理

- 解析顺序：`--proxy <url|端口>` > `RELEASE_SKILL_PROXY` > `HTTPS_PROXY`/`https_proxy`/`ALL_PROXY`/`all_proxy`/`HTTP_PROXY`/`http_proxy` > `git config http.proxy` / `https.proxy`。
- 解析后脚本设置 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`（大小写都设），`git`、`gh`、`npm`（含 PTY 的首次发布/Trusted Publisher）都会继承；`--proxy 10808` 等价于 `http://127.0.0.1:10808`。
- 一次配置（推荐）：`git config --global http.proxy http://127.0.0.1:10808`、`git config --global https.proxy http://127.0.0.1:10808`。也可以每次在命令后加 `--proxy http://127.0.0.1:10808`。
- 直连 npm registry 的元数据 fetch 目前不走该环境变量（该域名通常可直连）；GitHub 的 `git push`、`gh` API 走代理。

## 验证状态（如实）

- **日常发版已真实跑通（2026-12-30）**：用 `release.mjs` 发布 `dsh-team-orchestrator@0.1.2`：自动提交版本、推送、创建并发布 GitHub Release v0.1.2、等 Actions 成功、等 npm 出现 0.1.2，并完成验收（发布者 GitHub Actions / Trusted Publisher、provenance 有、tarball 与本地一致）。见该仓库的 v0.1.2 Release/Actions/npm。
- **首次开通也已真实跑通（2026-12-30）**：用 `bootstrap.mjs --confirm` 首次发布本 skill 到 npm（`@jojoman2024/dsh-release-skill@0.1.0`）：本地 WebAuthn 首版发布、首版 GitHub Release `v0.1.0`、Trusted Publisher 配置、推送 `.github/workflows/publish.yml`，并完成首版验收（本地发布无 provenance 属正常）。
- 本机验证：`npm test` 42/42（semver / notes / 版本计划 / package 元数据 / workflow 模板 / npm pack / fixture git 仓库的 release plan 与 dry-run / PTY 与 CLI 退出 / skill 契约 / 隐私扫描与代理解析）；对 `dsh-team-orchestrator` 的只读 `preflight`、`verify.mjs`（0.1.1/0.1.2 通过）、`release.mjs --dry-run`、`bootstrap.mjs --dry-run`（fixture）。
- 已安装到 `~/.dsh/skills/release`（junction），DSH 已发现 `release` skill 并成功通过 `skill` 工具加载。
- 底层的 GitHub Release → Actions → npm OIDC 流程已经在 `dsh-team-orchestrator` 的 v0.1.1 上实测通过（详见该仓库）；本 skill 封装的是同一套流程。
- PTY 回执问题已在 0.1.1 修复：`runInteractiveNpm` 执行完后 CLI 显式退出，新增 `pty-npm` CLI 退出回归测试；此前 0.1.0 的首次开通实际上已完成，只是进程被 node-pty 句柄挂住导致外层没拿到回执。
- 本次还用隐私扫描清理了 `dsh-team-orchestrator` 的旧 Git 历史（旧的本机用户目录路径与中继地址）：重写后当前文件与历史均 0 命中；同名 tag `v0.1.1` 已更新到重写后的提交。由于 npm 元数据不可改，旧版本 `0.1.0/0.1.1` 的 `gitHead` 仍指向重写前的 commit SHA；`0.1.2` 起与新历史一致。

运行测试：

```powershell
npm test
```

## License

MIT
