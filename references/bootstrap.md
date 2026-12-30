# 首次开通协议（GitHub + npm + Trusted Publisher）

适用：`preflight.mjs` 返回 `mode: "bootstrap"`——首次把项目发到 GitHub / npm，或 npm 包已存在但还缺发布 workflow / Trusted Publisher。

## 前置条件

- `gh` 已登录：`gh auth status`（需有建仓/推送权限）。
- `npm` 已登录：`npm whoami` 返回你的账号。
- 目标目录有合法 `package.json`（含 `name`、`version`）。
- `package.json` 有 `license`；缺失时需用户确认（默认建议 MIT），再传 `--license MIT`（脚本会写入 license 并生成 LICENSE）。
- 工作区干净；如果是全新目录且还没有任何提交，脚本会创建初始提交（`.gitignore` 会补 `node_modules/` 等）。
- 首次发布会两次打开浏览器请用户按安全密钥（一次 `npm publish`、一次 `npm trust github`）；之后发版不再需要。
- 本脚本使用 skill 依赖里的 npm 12 与 node-pty；若提示依赖缺失，先在 skill 目录运行 `npm install`。
- **隐私**：脚本会扫描当前文件（含未跟踪且未忽略的文件）与最近 Git 历史；当前文件命中 `PRIVACY_FOUND`、历史命中 `PRIVACY_HISTORY` 都会拒绝。先清理/重写历史；只有明确同意保留已有历史时才加 `--allow-history-privacy`。
- **代理**：脚本自动读取 `--proxy`、环境变量或 `git config http.proxy`（例如 `git config --global http.proxy http://127.0.0.1:10808`）；GitHub 连接超时/重置时先确认代理。

## 1. 检查并预览

```powershell
node <skill-dir>/scripts/preflight.mjs --repo <仓库> --json
node <skill-dir>/scripts/bootstrap.mjs --repo <仓库> --dry-run
```

`--dry-run` 会给出：`mode`（bootstrap-fresh / bootstrap-existing）、仓库 `owner/repoName`、可见性、npm 包名、目标版本、将补的 package.json 字段、是否补 LICENSE、是否创建 workflow、`needsTrust`。

## 2. 首次向用户确认（只确认一次）

把下面的**关键信息**展示给用户并等待确认，之后才加 `--confirm`：

- GitHub 仓库：`<owner>/<repoName>`，可见性 `public`（默认）或 `private`；
- npm 包名：`<package.json name>`；
- 版本：新包用 `package.json` 的 `version`；已有 npm 包用 `targetVersion`（由 `--version`/`--bump` 或提交推断）；
- 首次发布需要用户在浏览器按两次安全密钥，且会创建 GitHub 仓库 / 发 npm；如果已有历史提交且工作区不干净，脚本会拒绝，需先处理；
- 如果 `package.json` 缺 license：问用户选什么（可建议 MIT）；
- 如果 npm 包名被其他用户占用：停下询问是否换名（例如加 `@<账号>/` 前缀）并同步改名；**不要自动改名**；
- 如果 GitHub 仓库名已被占用且本地没有对应 remote：停下询问复用还是改名。

有需要改的字段就用标志覆盖：`--repo-name`、`--owner`、`--visibility public|private`、`--license MIT`、`--version X.Y.Z`、`--bump patch|minor|major`、`--notes "..."`、`--proxy <url|端口>`。

## 3. 执行

用户确认后：

```powershell
node <skill-dir>/scripts/bootstrap.mjs --repo <仓库> --confirm [--repo-name ...] [--visibility public] [--license MIT] [--version X.Y.Z] [--notes "..."]
```

过程中浏览器会打开两次，请用户用安全密钥/Windows Hello 完成验证；终端会打印 `[NPM_AUTH_URL] ...`，若浏览器没自动打开，请让用户手动打开该链接。

### 新包（npm 上还没有这个包）的执行顺序

1. 初始化 Git（如需要）+ 初始提交；补 `.gitignore`（如缺失）。
2. 写 `package.json` 的发布字段（移除 `private`、`repository`/`homepage`/`bugs`、`publishConfig`），按需生成 `LICENSE`；`npm pack --dry-run` 校验 `main`/`exports`/`bin`/`dsh.bundle.patch` 等入口都在发布包里。
3. 提交发布准备改动（**此时不含 workflow**）→ 创建/推送 GitHub 仓库。
4. 本地 `npm publish --access public`（WebAuthn，首次 2FA）→ 等 npm 上出现该版本。
5. 创建并发布**首版** GitHub Release `v<version>`（此时 workflow 还不在默认分支，所以不会触发重复发布）→ 本地补打 tag。
6. `npm trust github <包名> --file publish.yml --repo <owner>/<repo> --allow-publish`（WebAuthn，第二次 2FA）。
7. 验收首版（本地发布没有 provenance 属正常）：`verifyRelease(expectTrusted=false, expectActions=false)`。
8. 写入并按 `.github/workflows/publish.yml` 模板提交、推送 workflow。
9. 汇报完成；从下一个版本起，Release 自动同步 npm。

### 已有 npm 包（缺 workflow / Trusted Publisher）

1. 补 `publish.yml`（若缺）与 package.json 发布字段；提交并推送。
2. 若 `needsTrust`（缺 workflow，或 npm 最新版不是 Trusted Publisher 发布）：执行 `npm trust github`（WebAuthn）。
3. 走与日常发版相同的 Release 流程（见 `references/release.md`）：升版本/提交/推送 → 创建 Release → 等 Actions → 等 npm → 验收。

## 4. 汇报与后续

成功汇报：GitHub 仓库链接、首版/新版本 Release 链接、npm 链接、`publish.yml` 已推送、后续发版无需安全密钥。

失败时按错误码读 `references/troubleshooting.md`。**不要直接重复执行 `bootstrap.mjs`**：可能已经建了仓库 / 发了首版 / 建了 Release / 配了 Trusted Publisher。先检查哪些步骤已完成，再决定是补 workflow、补 trust，还是改走 `release.mjs`。

- `PRIVACY_FOUND`：当前文件命中隐私规则。清理后重跑（见 troubleshooting「隐私信息」）。
- `PRIVACY_HISTORY`：历史提交树里有本机路径/token/隧道地址等。重写历史后重跑；确实要保留历史才用 `--allow-history-privacy`。

## 注意

- 首次 npm 发布没有 provenance，发布者是用户账号（不是 GitHub Actions），这是预期；不要把 `verify --allow-local-publish` 的通过误认为后续版本也无需检查。
- `npm publish` 首次可能暂存/处理几十秒（出现 `0.0.0-stage` 占位版本是正常的）；脚本会等 `v<version>` 真正出现后再继续。
- 不自动改 npm 包名；不自动创建非 GitHub remote；不自动改名已存在的 GitHub 仓库。
- 不在 `package.json` 里放 token、不在 CI 里放 `NPM_TOKEN`；后续用 OIDC Trusted Publisher。
