# 安卓内置更新

带更新器的 APK 支持**国内镜像优先 + GitHub 官方源兜底**双通道更新，无需常开 VPN 即可自动检查并下载更新。只有发现更高的三段式版本号，且通过 SHA-256 与同签名证书校验时，才会调起系统安装器。

## 双源通道与安全校验

1. **检查清单（`update.json`）顺序**：
   - 优先国内直连：通过 GitCode 免登录最新 Release 接口 `https://api.gitcode.com/api/v5/repos/silentfire123/waimai-query-assistant/releases/latest` 获取稳定标签，再下载该 Release 附件 `https://gitcode.com/silentfire123/waimai-query-assistant/releases/download/<tag>/update.json`（跳转至 `file-cdn.gitcode.com` 国内 CDN，连接 6 秒 / 读取 8 秒快速切换）
   - 自动兜底官方：`https://github.com/silentfire123/waimai-query-assistant/releases/latest/download/update.json`
2. **下载安装包（`waimai-assistant-<versionName>.apk`）顺序**：
   - 客户端**不信任**清单中自带的任意链接，仅按白名单模板依次尝试：
     1. GitCode Release：`https://gitcode.com/silentfire123/waimai-query-assistant/releases/download/<versionName>/<apkName>`（跳转至 `file-cdn.gitcode.com` 国内 CDN）
     2. GitHub 官方 Release：`https://github.com/silentfire123/waimai-query-assistant/releases/latest/download/<apkName>`
3. **双层安全校验**：任一源下载完成后均强制核验 `SHA-256` 与已安装 APK 的**签名证书一致性**；镜像若校验不通过会自动放弃并回退下一源，绝不安装被篡改的安装包。

## Release 约定

每次在 GitHub 发布时仍保持以下约定：

- Release 标签使用三段式版本号，例如 `1.3.3`；GitHub 的 `latest` 接口不会选择草稿或预发布版本。
- APK 资产命名为 `waimai-assistant-<versionName>.apk`，例如 `waimai-assistant-1.3.3.apk`。
- 同一个 Release 上传 `SHA256SUMS.txt`，其中包含 APK 文件名和 SHA-256 摘要。
- 同一个 Release 上传名为 `update.json` 的资产，内容至少包含 `versionName`、`versionCode`、`apkName`、`sha256` 和 `notes`。
- `update.json` 的 `notes` 写本次升级说明；内容会直接显示在 App 弹窗中，建议先写用户能看到的变化和已知限制。
- `versionCode` 必须单调递增，包名必须保持 `local.waimai.assistant`，签名必须继续使用同一把签名密钥。

## 自动同步到 GitCode 国内镜像

仓库已内置 [sync-mirror.yml](../.github/workflows/sync-mirror.yml)：每次在 GitHub 发布正式 Release（或在 Actions 页面手动点击 Run workflow）时，自动校验 SHA-256、创建/更新对应版本的 GitCode Release，通过官方 `upload_url` 接口上传 `update.json`、`waimai-assistant-<version>.apk` 与 `SHA256SUMS.txt`，并在末尾免登录冒烟校验 `releases/latest`、`update.json` 和 APK SHA-256 完全一致。

一次性配置步骤：
1. 注册 GitCode 账号并创建公开仓库 `silentfire123/waimai-query-assistant`（如用户名与 GitHub 不同，需同步修改 `UpdateManager.GITCODE_REPOSITORY` 并在 GitHub 仓库 Variables 中配置 `GITCODE_REPO`）。
2. 在 GitCode 个人设置生成具备仓库写入权限的私人令牌（Access Token）。
3. 在 GitHub 仓库 `Settings → Secrets and variables → Actions` 新增 Secret `GITCODE_TOKEN`。
4. 在 GitHub Actions 手动运行一次 `sync-gitcode-mirror` 即可将当前最新 Release 立即同步过去；未配置 `GITCODE_TOKEN` 前该 Workflow 会温和跳过，App 端会自动回退到 GitHub 官方源。

更新器清单示例：

```json
{
  "versionName": "1.3.3",
  "versionCode": 22,
  "apkName": "waimai-assistant-1.3.3.apk",
  "sha256": "<APK_SHA256>",
  "title": "1.3.3 正式版",
  "notes": "- 新增国内 GitCode 镜像优先更新通道，免 VPN 自动检查更新\n- 启动自动检查增加 12 小时节流\n- 查询前检测 VPN 弹窗提醒，减少误触发 403 冷却"
}
```

## 用户流程

1. App 启动后按 **12 小时节流**在后台检查更新（上次成功检查后 12 小时内不再重复自动请求；网络失败不写冷却，且不阻断正常查询）。
2. 在右上角「设置 → 检查更新」手动触发时**不受 12 小时节流限制**，立即走双源实时检查。
3. 发现新版本时显示版本号和 `update.json` 的 `notes`，并提供「立即更新」与「暂不更新」两个按钮。
4. 选择「立即更新」后按镜像优先顺序下载 APK，先校验 SHA-256 与同签名证书，再交给 Android 系统安装器。
5. Android 可能要求用户允许该应用安装未知来源应用；返回 App 后会继续打开安装器。
6. 安装仍由系统确认，不能静默安装。若设备仍开启 VPN，点击「查询重合商家」前会弹出确认提醒（支持「本次打开不再提醒」），避免全局代理误触小蚕 403 冷却。

## 首次启用

已发布的 1.0.6 APK 没有更新器，不能自动把更新器注入已安装程序。1.0.7 及之后版本已内置更新器；要启用国内免 VPN 双源更新通道，需先升级到包含本次双源更新器的版本。
