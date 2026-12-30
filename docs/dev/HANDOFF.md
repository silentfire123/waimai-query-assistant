# 接续开发入口

当前范围以 [PRODUCT.md](PRODUCT.md) 为准（三平台聚合：小蚕 + 晓晓优选 + 歪麦 45 分钟防封硬冷却，支持安卓独立 APK、本地网页版与 Windows Electron 桌面小组件）。先读 [README.md](../../README.md)、[PRODUCT.md](PRODUCT.md) 和 [QA.md](QA.md)；旧单渠道过渡与更早多渠道历史记录见 [docs/history/README.md](../history/README.md)。

## 当前实现

- **三平台采集、匹配与报告**：
  - 小蚕采集、活动时段、多点扩搜、偏好规范化、匹配与报告：`core.mjs`；跨平台完整同名候选匹配与闪购过滤：`matcher.mjs`。
  - 晓晓优选客户端：`xiaoxiao.mjs`（需 `xx-token`，AES-256-CBC 解密）；歪麦霸王餐客户端：`waimai.mjs`（需 `token`，动态 RSA/AES 密钥 + 45 分钟持久化防封冷却 + `cities.json` 城市名兜底）。
  - 统一调度入口：`collector.mjs`（三平台按域名并发拉取，各平台内部严格串行分页与停顿，透传 `AbortSignal` 支持中途停止）。
- **双端运行适配与状态机**：
  - Node 平台：`platform.mjs`；Android 平台：`android/mobile/platform.android.mjs`（支持 `cancelHttp` 真实取消在途请求与 `setKeepScreenOn`）。
  - 桌面状态与落盘：`server.mjs`；手机本地状态机：`android/mobile/api-engine.mjs`；共用界面：`web/`；Windows 桌面小组件：`desktop/`。
  - 双端共用 `/api/prefs` 统一持久化界面偏好（主题、星标收藏、常用搜索词、扩搜半径，避免 Android WebView 禁用 DOM Storage 及桌面小组件随机端口导致重启丢失）；共用轻量 `/api/status` 专供查询期轮询（不序列化整份报告、不触发 Keystore 重复解密）。
- **Android 原生层**：
  - `MainActivity.java` 拆分为 3 线程 `httpWorker` + 单线程 `ioWorker`；提供 `cancelHttp`、`setKeepScreenOn`、`openMeituan`、`openXiaochan`、`openWechat`、暗色自适应原生弹窗（使用 `builder.getContext()`）、室内定位 8 秒兜底（API 31+ 接入 `FUSED_PROVIDER`）与空闲双按返回桌面。
  - `PhoneStore.java` 缓存脱敏后的 `publicConfig`（仅在保存凭证时失效）；`Upstream.java` 追踪活跃 `HttpsURLConnection` 以支持实时取消；`UpdateManager.java` 支持下载百分比进度与启动清理已安装的旧更新包。
- **打包门禁**：
  - `scripts/prepare-android.mjs` 白名单与 `scripts/verify-android-apk.ps1` 同步维护；`desktop/package.json` 的 `extraResources` 维护桌面便携版资源清单。

## 必须保留的产品口径

- 网页／手机／桌面小组件小蚕每类 10/20 页（默认 20）；CLI 1–10 页（默认 5）。多点扩搜（3/5/10km）仅作用于免登录的小蚕，绝不作用于晓晓与歪麦。
- 满返含固定返；未知门槛不等于零门槛。同 ID 确认与规范化完整同名候选分开，不做模糊相似度猜测，已知不同美团 ID 绝不合并。
- 小蚕 HTTP 403 一律走 `UPSTREAM_WAF` 立即停止共享网关，记录非阻塞 10 分钟软冷却提示（方便关闭 VPN 后立即重试）；歪麦严格执行 45 分钟持久化防封硬冷却（仅零门店请求中止时不锁冷却）。
- 保留 Android WebView `setDomStorageEnabled(false)` 与显式网络白名单（`NetworkPolicy.java`）安全边界；只用隔离临时目录构造 QA 数据，不提交凭证、位置、原始响应或签名私钥。
- 新正式安装包须递增 `versionName` 与 `versionCode`，沿用原测试签名覆盖安装；旧 Release、标签与附件保留。
