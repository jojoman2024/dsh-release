---
name: release
description: 发版、发布到 GitHub / npm、上传仓库、让 GitHub Release 自动同步 npm、配置 Trusted Publisher 或排查发布失败时使用；先读本文件路由，只按需读 references 里的对应协议。
---

# Release 路由（先读这里，不要一次读完 references）

本 skill 把「发 GitHub、发 npm、Release 自动同步 npm」做成脚本 + 按需协议。**SKILL.md 只是路由**；完整步骤在 `references/`，一次只读当前需要的一份。相对路径都相对本 skill 目录（加载结果会给出 base directory）；在目标项目里执行脚本时，用 `<skill-dir>/scripts/...`。

## 第一步：只读检查

在目标仓库运行：

```bash
node <skill-dir>/scripts/preflight.mjs --json
```

按返回的 `mode` 和 `blockers` 路由：

| 结果 | 只读这一份 |
|---|---|
| `mode: "release"` 且 `blockers` 为空 | `references/release.md` |
| `mode: "bootstrap"` | `references/bootstrap.md` |
| `mode: "blocked"` / 脚本失败 / 发布出错 | `references/troubleshooting.md` |
| 只需要验收 | `references/verify.md` |

不要同时读多份协议；按错误码只拣相关小节。

## 授权与确认

- 用户明确说「发版 / 发布 / 同步 npm / 上传到 GitHub」= **授权执行该流程到最终发布**，不要每步再问。只有缺关键信息、出现异常或需要一次性选择时才问。
- **首次开通**（建 GitHub 仓库 / 选可见性 / 首版 npm 发布）必须先向用户确认一次：仓库名、npm 包名、可见性（默认 public）、首版版本号；确认后才给 `bootstrap.mjs` 加 `--confirm`。
- npm 包名沿用 `package.json`；被占用就停下问用户，**不要自动改名**。
- 版本号：请求里给了就用；没给按上一个 `v*` tag 以来的提交推断（breaking→major、feat→minor、其余→patch）。自动推断失败就按协议问用户或 `--version`。
- 工作区必须干净；有未提交改动就停下问用户，不擅自提交无关文件。
- 不要存任何 npm token。首次发布/配 Trusted Publisher 走脚本的浏览器 WebAuthn（用户在浏览器按一次安全密钥）；日常发版走 OIDC，不需要密钥。
- 发布前会自动扫描隐私/敏感信息（本机用户路径、token、私钥、隧道/中继 URL、session id）：当前文件命中会拒绝（`PRIVACY_FOUND`）；历史提交命中在 preflight 中警告，首次开通（bootstrap）会拒绝（`--allow-history-privacy` 默认不要放行）。清理见 troubleshooting「隐私信息」。
- 代理：脚本自动读取 `--proxy`、`RELEASE_SKILL_PROXY`、`HTTPS_PROXY`/`ALL_PROXY` 或 `git config http.proxy`（例如 `git config --global http.proxy http://127.0.0.1:10808`）并让 git/gh/npm 走代理；GitHub 连接超时/重置时先确认代理已配置。
- 不要把完整协议或本 skill 内容复述给用户；只汇报结果、链接和需要用户操作的点。

## 常用入口

- 日常发版：`node <skill-dir>/scripts/release.mjs --repo <仓库> [--version X.Y.Z] [--notes "说明"]`（见 `references/release.md`）。
- 首次开通：`node <skill-dir>/scripts/bootstrap.mjs --repo <仓库> --confirm ...`（见 `references/bootstrap.md`）。
- 验收：`node <skill-dir>/scripts/verify.mjs --repo <仓库> --json`（见 `references/verify.md`）。
