# 发布验收协议

适用：只想检查某次发布是否完整，或 `release.mjs` 报 `VERIFY_FAILED` 后定位。日常发版脚本会在发布后自动验收，通常不需要单独读本文件。

## 命令

```powershell
node <skill-dir>/scripts/verify.mjs --repo <仓库> [--version X.Y.Z] [--json] [--proxy <url|端口>] [--allow-local-publish] [--no-tarball]
```

- 版本默认取 `package.json` 的 `version`；检查历史版本时传 `--version`，并先把工作区检出到该版本对应的 tag/提交（否则本地 pack 与发布包不一致是预期结果）。
- 默认要求发布者必须是 GitHub Actions / Trusted Publisher 且有 provenance；**首次本地发布的版本**加 `--allow-local-publish`。
- `--json` 输出完整结果；`--no-tarball` 跳过下载 tarball 解包比对（网络慢时可用）。

## 检查项

1. GitHub Release `v<version>` 存在、不是 draft。
2. 对应 tag 的 Actions 运行（`publish.yml`，`release` 事件）存在且 `conclusion === success`。
3. npm registry 上存在 `package@version`；`_npmUser` 是 GitHub Actions（`npm-oidc-no-reply@github.com`）且带 `trustedPublisher.oidcConfigId`；`dist.attestations.provenance` 存在。
4. npm 元数据里的 `gitHead` 等于 tag 对应的提交。
5. 本地 `npm pack --dry-run --json --ignore-scripts` 的 `shasum` 等于 npm 的 `dist.shasum`（证明发布包就是当前检出内容）。
6. 下载 tarball 解包：`package.json` 与本地逐字节一致；若 `package.json` 有 `dsh` 字段，还比对 `lib/client.js`。

首次本地发布（`--allow-local-publish`）：发布者是用户账号、无 provenance、无 Actions 运行属于正常；但 GitHub Release、npm 版本、`gitHead`、tarball 与本地内容仍应通过。

## 结果

- 退出码 0 = 全部通过；非 0 = 失败，`errors` 给出具体项。
- 可能只是 npm 处理延迟：如果 Actions 已成功且 npm 版本尚未出现，等几十秒再验；不要重复发布同一版本。
- 失败后不要为了“让它绿”而修改本地文件后重验（本地 pack 会变）；应确认发布的版本是否来自提交 `gitHead`。
