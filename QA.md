# 验证说明

更新：2026-12-30（v1.3.2）。当前源码在 1.3.1 基础上将小蚕比例返切换至免登录 `SilkwormRcsService.MeituanShangjinGetPoiList`，修复上游 401 失效并校准评价条件与多点扩搜限距；历史版本记录见 [docs/history/README.md](docs/history/README.md)。

## 回归入口

```powershell
npm test
npm run android:assets
```

同时执行桌面 Electron 烟测与 Android 完整构建/JVM 自测：

```powershell
# Android 完整构建 + 签名校验 + ZIP 门禁
.\scripts\build-android.ps1 -JavaHome <JDK> -PlatformJar <android.jar> -BuildTools <build-tools> -SigningKey <jks>

# Windows 桌面小组件烟测
cd desktop && .\node_modules\.bin\electron.cmd . --smoke-test
```

## 本轮重点覆盖（2026-12-30 · v1.3.2）

- **小蚕比例返新接口协议与实网验证**：验证 `SilkwormRcs / SilkwormRcsService.MeituanShangjinGetPoiList` 的请求头（含 `x-City`）、请求体（`lng`/`app_id:10`/`sort_type:0`/`search_word:""`/`page_pv_id`）及 `poi_list` 分页（含服务端维持同一 `page_pv_id` 推进翻页）；本机通过真实网页服务 `createApp` 实网查询西部云谷，满返与比例返均 0 错误返回并成功检出重合门店。
- **评价条件与多点扩搜回归**：新增单测验证 `rebate_condition` 优先口径（`99` 无需评价、`2` 图文评价、`0` 标为需核对评价要求不误判免评，兼容旧 `plan_activity_type`）；验证 3/5/10 公里多点扩搜下无坐标比例返门店的配对距离判定、中心点保留及周边未配对项剔除；验证 `validateInput` 兼容 `poi_list`/`list`/`feed_items`。
- **原生与打包门禁**：全量 Node 单测 172/172 零失败；JVM 实测 `NetworkPolicy.check` 放行 `SilkwormRcsService.MeituanShangjinGetPoiList` 并拒绝已退役的 `FusionService.GetMeiTuanPromotions`；APK v1.3.2（`versionCode=21`）沿用同证书 v2/v3 签名并通过 ZIP 门禁；Windows 桌面小组件 `--smoke-test` 与便携版打包通过。

## 历史重点覆盖（2026-12-29 · v1.3.1）

- **双端统一偏好持久化（`/api/prefs`）与轻量轮询（`/api/status`）**：验证在 Android WebView 彻底禁用 `localStorage` 及桌面小组件每次随机端口重启的场景下，主题、星标收藏、常用搜索词与扩搜范围均可立即生效并跨重启保留；验证手机端 `/api/status` 轮询期间 0 次调用 Keystore 凭证读取。
- **小蚕 HTTP 403 精确判封与非阻塞 10 分钟软冷却**：验证任意正文（含空正文）的 HTTP 403 均判定为 `UPSTREAM_WAF`、展示 VPN 提示与 403 软冷却倒计时，关闭 VPN 手动重试成功后自动清除。
- **三渠道并发采集、可中断取消与限距边界**：验证小蚕/晓晓/歪麦按域名并发拉取与 `AbortSignal` 实时中止（歪麦未发列表请求即中止时不触发 45 分钟冷却）；验证多点扩搜限距保留中心单点的无距离晓晓/歪麦门店，同时继续按契约剔除小蚕未知距离及超距门店；验证歪麦缺失 `city` 时按 `adcode` 从 `cities.json` 反查。
- **前端与移动端交互**：验证「只看免评价」兼容晓晓「无需反馈」、切 Tab 保留搜索词、非重合页隐藏「只看 0 元/倒赚」、手机端按实际渠道智能展示「去小蚕 / 去微信」、桌面小组件 `.dw-scroll-root` 驱动「回到顶部」按钮。
- **原生与打包门禁**：全量 Node 单测通过；Java `--release 8` 编译、D8 DEX、aapt2、zipalign、apksigner v2/v3 校验、`verify-android-apk.ps1` ZIP 门禁、JVM 37 项 `NativeSelfTest` 及 Electron 桌面小组件 `--smoke-test` 全部通过。

## 验收边界

尚未连接 Android 真机或模拟器；暗色模式原生弹窗渲染、室内 `FUSED_PROVIDER` 8 秒定位兜底、`FLAG_KEEP_SCREEN_ON` 息屏防冻结、微信跳转、真实 APK 覆盖安装与下载进度刷新，以及 Windows 多显示器与便携版开机自启仍需真机实测确认。
