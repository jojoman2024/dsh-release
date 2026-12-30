# 日常发版协议（GitHub Release → 自动同步 npm）

适用：`preflight.mjs` 返回 `mode: "release"`（GitHub remote、npm 包、`publish.yml` 和 Trusted Publisher 都已就绪）。用户明确说「发版 / 发布 / 同步 npm」即视为授权走完整流程。

## 1. 确认状态

在目标仓库运行（只读）：

```powershell
node <skill-dir>/scripts/preflight.mjs --repo <仓库> --json
```

要求 `mode === "release"` 且 `blockers` 为空。关注：

- `git.clean`：必须为 true。有未提交改动 → 停下让用户先提交/暂存，**不要**擅自提交无关文件。
- `workflow.preferred`：应为 `publish.yml`（或用户自定义的 release→npm publish workflow）。
- `published.latest`：npm 当前最新版本。
- `release.baselineTag` / `commitsSince` / `suggestedVersion` / `versionError`。
- `privacy.currentCount`：必须为 0（脚本会以 `PRIVACY_FOUND` 拒绝发布）；`privacy.historyCount > 0` 时脚本只警告——历史已公开，是否重写历史问用户。
- `proxy`：脚本使用的代理（来自 `--proxy`、环境变量或 `git config http.proxy`）；`null` 表示直连。GitHub 超时/重置时确认已配置代理，如 `git config --global http.proxy http://127.0.0.1:10808`，或命令加 `--proxy http://127.0.0.1:10808`。

如果 `versionError` 是 `NO_BASELINE_TAG`：本地没有 `v*` tag。先尝试 `git fetch --tags origin`（网络失败可重试）；或让用户指定版本号（`--version`）。如果 `NO_NEW_COMMITS`：自上个 tag 以来没有新提交，问用户是否指定版本，或先提交改动。

## 2. 决定版本号与说明

- 用户在请求里给了版本（如「发版 0.2.0」）→ 加 `--version 0.2.0`。
- 没给 → 不传 `--version`，脚本按上个 `v*` tag 以来的提交推断：`BREAKING CHANGE` / `!:` → major，`feat` → minor，其余 → patch。
- 用户给了 Release 说明 → 加 `--notes "..."`；没给 → 脚本自动按提交生成，不要为空。
- `package.json` 的版本已经高于 npm 最新版时，脚本会直接使用 `package.json` 的版本，不会重复 bump。

## 3. 执行

```powershell
node <skill-dir>/scripts/release.mjs --repo <仓库> [--version X.Y.Z] [--notes "说明"] [--proxy http://127.0.0.1:10808]
```

可选 `--dry-run` 只预览计划（不改文件、不推送、不发布），`--skip-tests` 跳过本地 `npm test`。

脚本会依次：

1. 确认工作区干净、分支、GitHub/npm 登录、发布 workflow 存在。
2. 若配置了 `test` 脚本，先在本机跑 `npm test`（CI 里也会再跑一次）。
3. 更新 `package.json`（以及存在的 `package-lock.json` / `npm-shrinkwrap.json`）到目标版本。
4. 提交 `chore(release): vX` 并推送当前分支（网络失败自动重试 3 次；如果 `package.json` 已是目标版本则跳过版本提交，直接创建 Release）。
5. 用 `gh release create vX --target <分支>` 创建并**发布** GitHub Release（说明自动生成或来自 `--notes`）。
6. 等待 `publish.yml` 对应的 Actions 运行成功（失败会给出运行链接）。
7. 等待 npm 上出现新版本（可能有几十秒处理延迟）。
8. 跑验收：发布者必须是 GitHub Actions / Trusted Publisher、provenance 存在、`gitHead` = tag 提交、本地 pack shasum = npm `dist.shasum`、tarball 中 `package.json`（DSH 插件还有 `lib/client.js`）与本地一致。
9. 本地补打 `vX` tag（方便下次自动推断版本）。

## 4. 汇报

成功时只汇报：版本号、GitHub Release 链接、Actions 运行链接、npm 链接、发布者/Trusted Publisher、provenance 与 tarball 校验结果。不要复述协议或贴出大段日志。

如果失败，读 `references/troubleshooting.md` 中对应错误码那一节；不要盲目重复 `release.mjs`。注意有些步骤可能已经完成（例如版本提交/Release/Actions 已产生）。

## 常见错误码

| 错误码 | 含义 | 下一步 |
|---|---|---|
| `DIRTY_TREE` | 工作区有未提交改动 | 让用户提交或暂存；不要自动提交 |
| `PRIVACY_FOUND` | 当前文件含本机路径/token/隧道地址等 | 先清理后再发；看 troubleshooting「隐私信息」 |
| `NO_BASELINE_TAG` | 没有 `v*` tag 基线 | `git fetch --tags origin`，或加 `--version` |
| `NO_NEW_COMMITS` | 自上个 tag 后没有提交 | 让用户提交，或指定版本 |
| `VERSION_NOT_GREATER` | 目标版本 ≤ npm 最新版 | 用更高版本 |
| `VERSION_BEHIND` | 目标版本 < package.json 当前版本 | 提高目标版本 |
| `VERSION_ALREADY_PUBLISHED` | 该版本已在 npm 上 | 换版本 |
| `WORKFLOW_MISSING` / `WORKFLOW_NO_OIDC` | 缺发布 workflow 或缺 `id-token: write` | 先走 bootstrap/修 workflow |
| `GIT_PUSH_FAILED` | push 失败（常见：连接被重置） | 脚本已重试；仍失败则检查网络，之后可重跑同一命令（版本提交已存在时会跳过提交） |
| `RUN_NOT_FOUND` / `WORKFLOW_FAILED` | 没触发 Actions 或运行失败 | 检查 workflow 是否在默认分支、Release 是否发布、看 Actions 日志 |
| `NPM_NOT_AVAILABLE` | Actions 成功但 npm 上还没出现版本 | 多为 npm 处理延迟；稍后 `verify.mjs` 再验，别重复发布同一版本 |
| `VERIFY_FAILED` | 发布后验收不通过 | 看错误里的具体文件/元数据项；不要重复发同一版本 |
