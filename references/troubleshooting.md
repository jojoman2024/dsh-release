# 发布排障

只读与当前错误码相关的部分。脚本错误统一格式：`ERROR [CODE] message`。

## 权限 / 身份

- **`GH_NOT_AUTHENTICATED`**：`gh` 未登录。让用户在终端运行 `gh auth login`（或检查 `gh auth status`），不要在对话里索要 token。
- **`NPM_NOT_AUTHENTICATED`**：`npm whoami` 失败。让用户在终端完成 `npm login --auth-type=web`；不要用环境变量/NPM_TOKEN 绕过。
- **`NPM_NAME_TAKEN`**：npm 上已有同名包且维护者里没有当前账号。停下问用户换名（可加 `@<账号>/` 前缀），不要自动改名。若换 scoped 名，需要同步 `package.json` 的 name、DSH 插件的 `cordis.patch.yml` name 与客户端 bundle id（`tsdown` 配置/构建产物），再重新构建。
- **`LICENSE_REQUIRED`**：`package.json` 缺 `license`。问用户选择；如 MIT，可加 `--license MIT`。不要擅自选。
- **`REPO_EXISTS`**：GitHub 已有同名仓库但本地没有 origin。问用户是复用已有仓库（手工加 remote / 推上去）还是改名；不要覆盖。
- **`UNSUPPORTED_REMOTE`**：origin 不是 GitHub。本 skill 只支持 GitHub。
- **`GIT_IDENTITY_MISSING`**：Git 缺 `user.name`/`user.email`，先配置。
- **`NODE_MODULES_NOT_IGNORED`**：没有 `.gitignore` 忽略 `node_modules`，拒绝初始提交；补 `.gitignore` 后再跑。

## 隐私信息

- **`PRIVACY_FOUND`**：当前工作树里有敏感模式（本机用户路径、token、私钥、隧道/中继 URL、`session-<id>`、`TOKEN=...`）。错误里给出文件:行、规则名与**打码后的**样本。用编辑器/Grep 打开对应位置：把 `C:\Users\<name>\...` 换成 `~/.dsh/...` 或 `<home>/...`；隧道/中继地址改成占位符或删掉；token/私钥直接移除并轮换。清理后重跑 `release.mjs`/`bootstrap.mjs`。不要用 `--no-verify` 之类方式绕过（本 skill 没有这种开关）。
- **`PRIVACY_HISTORY`**：当前文件干净，但最近提交的树里仍有敏感模式（`bootstrap` 默认拒绝，`release` 只警告）。要彻底去除必须重写 Git 历史，例如 `git filter-repo --replace-text replacements.txt`（或 BFG），然后强推并更新 tag。⚠️ 重写会改变全部 commit SHA；如果该版本已发布到 npm，npm 元数据的 `gitHead`/provenance 仍指向旧 SHA，GitHub 上的 tag/Release 需同步更新；已发布的版本不要盲目强推翻新，先停下来评估。只在用户明确同意时才加 `--allow-history-privacy` 保留历史。
- 隐私扫描范围：已跟踪文件 + 未忽略的未跟踪文件（`bootstrap` 初始提交会包含它们）；历史扫描取最近 100 个提交的树。扫描器不是完整 DLP：发布前仍应快速目检 README/研究笔记/截图等；不要在仓库里写代理地址、个人邮箱或本机绝对路径。

## PTY 命令完成但脚本不退出 / 没有回执

- 旧版 `bootstrap.mjs` 在 Windows 上跑完 PTY 步骤（首次 `npm publish` / `npm trust`）后可能已经打印结果、但 Node 进程被 node-pty 句柄挂住不退出，于是外层拿不到回执。**先检查实际状态**（`git log`、npm 版本、GitHub Release、workflow 提交），不要直接重跑。
- 已在 0.1.1 起修复：CLI 在 PTY 步骤结束后显式退出，并在 `tests/pty.test.mjs` 加了 `pty-npm` CLI 退出回归测试。若仍遇到旧版卡住，升级到 0.1.1+。

## 代理 / GitHub 连接

- 本机直连 `github.com` 可能超时/被重置，但 `api.github.com` 与 `registry.npmjs.org` 可能正常。脚本解析代理顺序：`--proxy` > `RELEASE_SKILL_PROXY` > `HTTPS_PROXY`/`ALL_PROXY`/`HTTP_PROXY`（大小写） > `git config http.proxy`/`https.proxy`。
- 一次配置：`git config --global http.proxy http://127.0.0.1:10808` 与 `git config --global https.proxy http://127.0.0.1:10808`；或每次命令加 `--proxy http://127.0.0.1:10808`（也接受只写端口 `10808`）。脚本会把代理写入 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY` 供 `git`、`gh`、`npm`、PTY 子进程继承。
- 若 `curl -x http://127.0.0.1:10808 https://github.com` 正常而 `git push` 仍失败：确认 `git config --get http.proxy` 有值、脚本输出/`preflight` 的 `proxy` 字段有值；必要时用 `--proxy` 显式传。`--proxy` 只对本次命令生效，不修改 git 配置。

## 工作区 / 版本

- **`DIRTY_TREE`**：有未提交改动。让用户提交或暂存；不自动提交无关文件。`git status --short` 查看列表。
- **`NO_BASELINE_TAG`**：本地没有 `v*` 版本 tag。先 `git fetch --tags origin`（网络可能不稳，可重试）；或明确传 `--version X.Y.Z`。
- **`NO_NEW_COMMITS`**：自上个 tag 以来没有新提交。提交改动，或显式指定版本。
- **`VERSION_NOT_GREATER` / `VERSION_BEHIND` / `VERSION_ALREADY_PUBLISHED`**：目标版本不符合要求；换更高版本。`npm view <包名> versions --json` 查看已发布版本。
- **`CONFIRM_REQUIRED`**：首次开通尚未得到用户确认。先把 `--dry-run` 的关键字段（仓库名、npm 包名、可见性、版本）给用户确认一次，再加 `--confirm`。日常发版不需要此标志。
- **`WORKFLOW_PRESENT_FIRST_RELEASE`**：新包首次开通时，仓库里已经有 release→npm publish 的 workflow。首次 npm 发布必须在本地完成，随后建首版 Release；如果 workflow 已在默认分支，Release 会触发重复发布。处理：先移除/改名该 workflow，或手工完成首版发布（本地 `npm publish` + `npm trust github`）后再用 `release.mjs`；不要硬跑。
- **`PACK_MISSING_FILES` / `PACK_FAILED`**：`npm pack --dry-run` 发现 `main`/`exports`/`bin`/`dsh.bundle.patch` 指向的文件不在发布包里。修正 `files`/`exports` 或先构建；不要用 `--ignore-scripts` 之类绕过。
- **`UNSUPPORTED_PACKAGE_MANAGER`**：检测到 `yarn.lock`；当前 workflow 模板只支持 npm / pnpm（`package-lock.json`/`npm-shrinkwrap.json` 或 `pnpm-lock.yaml`）。先确认 yarn 的 CI 安装步骤，或改用 npm/pnpm。

## 首次 2FA / WebAuthn

- **npm 账号只有 Security Key（安全密钥/通行密钥）**：没有 6 位 TOTP 验证码。脚本的 `pty-npm` 通过伪终端运行 npm，检测到 `https://www.npmjs.com/auth/cli/<id>` 后会自动打开浏览器，并在终端打印 `[NPM_AUTH_URL] ...`。让用户用安全密钥 / Windows Hello 完成验证；**不需要在终端按 Enter**。
- **浏览器没自动打开**：把打印的 `[NPM_AUTH_URL]` 链接给用户，手动在浏览器打开；脚本仍会等到 npm 完成。
- **`PTY_UNAVAILABLE` / `NPM_CLI_MISSING`**：skill 依赖没装好。在 skill 目录执行 `npm install`（会装 `node-pty`、`npm@12`）后重试；或让用户在可见终端手动运行对应命令（`npm publish --access public` / `npm trust github ...`）。
- **`PTY_TIMEOUT`**：用户没在 10 分钟内完成安全密钥验证。重跑；浏览器会重新出现验证链接。
- **`NPM_COMMAND_FAILED`**：脚本会打印 npm 输出末尾。常见原因：测试失败（看 `prepublishOnly`/`npm test` 输出）、版本已存在、包名/仓库权限问题。按实际错误处理，不要只看最后一行。
- **首次发布后 npm 上暂时没有版本 / 出现 `0.0.0-stage`**：npm staging/处理延迟；`0.0.0-stage` 是正常占位版本，不要删。脚本会轮询等真实版本；若被中断，稍后用 `verify.mjs` 确认，不要重复发布同一版本。
- **首次 npm 发布与后续不同**：首次是本机 WebAuthn 发布（发布者是用户账号、无 provenance）；这是正常的。后续 Release 走 OIDC，发布者为 GitHub Actions 且有 provenance。

## GitHub Actions / OIDC

- **`RUN_NOT_FOUND`**：创建了 Release 但没找到 `publish.yml` 的 Actions 运行。检查：
  1. workflow 文件必须已经提交并推到**默认分支**（只在 tag/分支里不算）；
  2. Release 必须点「发布」而不是 draft；
  3. 你用的 workflow 文件名必须和 npm Trusted Publisher 里配置的一致（`publish.yml`）；
  4. 触发的是 `release: types: [published]`。  
  到 `https://github.com/<owner>/<repo>/actions` 确认。
- **`WORKFLOW_FAILED`**：Actions 运行失败，脚本会给出运行 URL。到 Actions 日志看失败步骤：
  - 找不到 npm / OIDC 404 PUT / `Access token expired or revoked`：确认 workflow 使用 **Node 24**（自带 npm ≥ 11.5.1），且没有给 `actions/setup-node` 传 `registry-url`；不要放 `NPM_TOKEN`。
  - 404 PUT / 权限错误：检查 npm Trusted Publisher 四项是否逐字匹配——**Organization/user** = 仓库 owner、**Repository** = 仓库名、**Workflow filename** = 仅 basename（`publish.yml`，不带路径）、**Environment** = 空（workflow 没有写 `environment:`）；并确认允许 `npm publish`。
  - 测试失败：看日志修复后发**新版本**；同一个已发布版本不能重发。重跑失败 job 只在临时网络/基础设施故障时有意义。
- **`WORKFLOW_MISSING` / `WORKFLOW_NO_OIDC`**：仓库没有 release→npm publish 的 workflow，或缺少 `id-token: write`。走 `bootstrap.mjs` 补配置（已有 npm 包会走补配置路径），或按 `assets/publish.workflow.yml` 修正后提交推送。
- **Trusted Publisher 是否已配置？** `npm trust list <包名>`（npm 12）现在会要求 2FA；不要在非交互里调用。可在 npm 网站 `https://www.npmjs.com/package/<包名> → Settings → Trusted publishing` 查看，或让用户在有安全密钥的终端跑 `npm trust list`。`preflight` 根据最新 npm 版本的 `_npmUser.trustedPublisher.oidcConfigId` 推断上次发布是否走 Trusted Publisher。

## Git 网络

- **`git push` 连接被重置 / 超时**：脚本自动重试 3 次。仍失败时检查网络/代理；本地提交仍在。之后重新运行同一发布命令：如果 `package.json` 已是目标版本且已提交，脚本会跳过版本提交并继续（但需确认提交已推到远端；未推成功需先 `git push -u origin <branch>`）。GitHub 偶发 `github.com:443` 连接失败而后恢复，重试通常有效。

## 验收 / 发布后

- **`VERIFY_FAILED`**：看脚本给出的具体项（发布者、provenance、gitHead、本地 pack shasum、tarball 文件）。常见原因：
  - 本地工作区在发布后又被改动 → `localPack.shasum` 不等于 npm `dist.shasum`；用 `--version <发布版本>` 检查时确保检出到发布提交或还原改动；不要为让它通过而修改本地文件；
  - `gitHead` 与 tag 不一致：Release tag 与 npm 发布提交不同（例如 tag 建在了错误分支/提交）；确认 tag 指向发布提交；
  - 发布者不是 GitHub Actions：后续版本若走 OIDC 应为 GitHub Actions；首次本地发布用 `--allow-local-publish`；
  - provenance 缺失：Actions 运行可能没走 Trusted Publisher（检查 npm trust 配置与 workflow 权限）。
- **npm 页面显示 `Validating`**：不代表没发出去；以 registry 上版本、`npm pack` 产物与 metadata 为准（等待处理完成后复查即可）。
- **`NPM_NOT_AVAILABLE`**：Actions 成功但 npm 还没出现版本，常见为 npm 处理延迟（几十秒到几分钟）；稍后 `verify.mjs` 再查；不要重复发同一版本。
- **`npm trust list` 需要 2FA**：正常；只在需要人工检查时让用户在能看到浏览器的终端执行。不要在脚本里自动轮询它。
