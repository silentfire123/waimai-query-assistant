# 安卓独立版（自用测试版）

当前版本为 **[1.3.2 自用测试版](https://github.com/silentfire123/waimai-query-assistant/releases/tag/1.3.2)**（`versionCode=21`）。在 1.3.1 基础上将小蚕比例返切换至免登录美团赏金列表接口 `SilkwormRcsService.MeituanShangjinGetPoiList`（修复旧接口 `GetMeiTuanPromotions` 上游 HTTP 401 失效），校准 `rebate_condition` 评价条件与多点扩搜无距离过滤，并更新 `NetworkPolicy` 白名单。已安装 1.0.7~1.3.1 可通过内置更新升级（需可访问 GitHub 的网络），1.0.6 及更早版本需手动覆盖安装。沿用原测试签名，不要先卸载或清除应用数据。

目标：手机直接向美团外卖返现渠道查询；不需要电脑常驻或部署云服务器。**独立运行不是离线查询**，真实活动与地址搜索仍需联网。

默认仅启用免登录的小蚕（满返与比例返各自最多 20 页，可选 10 页）；可在手机设置中按需补充晓晓 `xx-token` 或歪麦 `token`。满返展示接口活动时段，比例返未提供时显示未知；活动分区、折叠和数量摘要双端共用。构建与合成测试不等于真机安装验收。

## 安装与首次使用

发布附件包括 `waimai-assistant-1.3.2.apk`、`waimai-assistant-desktop-1.3.2-portable.exe`、`SHA256SUMS.txt` 和供 App 读取的 `update.json`。本地发布产物在 `output/android/1.3.2/`，构建输出为 `android/build/waimai-assistant-standalone-test.apk`；这些生成产物不提交 Git。后续打包和上传要求见 [更新发布指南](../docs/android-updater.md)。

1. 将 APK 传到本人安卓手机，在文件管理器中打开；按系统提示仅为这次安装允许可信来源。不要关闭系统安全扫描。
2. 要求 Android 8.0 / API 26 或更新版本，以及 Android System WebView / Chrome 105 或更新版本。APK 没有 CPU 架构限制，无原生 `.so`。
3. 可展开底部的「更多工具与说明」点「查看演示」，检查显示与试算；演示数据完全虚构，不查询真实接口。
4. 「设置」/「修改」位置→点「获取当前位置」即可由手机系统识别地址、自动匹配行政区划并保存；若未能识别，可搜索附近小区或道路，选中后保存。搜索需要网络和上游可用。手机端不要求地图 Key，也不要求手填坐标或行政区划代码。
5. 需要本人凭证时，点击右上角「设置」或点击渠道状态条。不提供微信账号登录/自动提取凭证，不打包电脑 `.env` 或缓存。匿名可尝试查询，但不保证能翻完整名单。
6. 当前位置只在按钮触发时获取，需要系统定位授权和网络地址识别服务；匹配行政区划使用项目已有地址搜索能力，不需要配置高德 Key。若手机系统地址服务不可用或匹配距离过远，应用不会覆盖原位置，会提供附近地址搜索备选。
7. 查询时保持应用前台，尽量不锁屏。**没有后台常驻服务**；返回桌面、关闭或被系统回收可能中断。重启会提示上次中断，保留此前已完成的结果，不自动续查。
8. 诊断使用系统「另存为」保存 JSON；取消不会声称导出成功。诊断不包含地址、坐标、名单、凭证或原始响应。
9. 带更新器的版本每次启动会检查 GitHub 最新 Release。发现更高版本时弹窗展示 Release 说明，按钮为「立即更新」和「暂不更新」。立即更新会下载 APK、校验 SHA-256，再打开 Android 系统安装器；安装仍需用户确认，不能静默覆盖。

卸载 / 清除应用数据会删除位置、名单及凭证。自用测试签名不是应用商店发行签名；后续覆盖更新须沿用相同签名文件及包名 `local.waimai.assistant`。

## 实现

- `core.mjs`：原有采集、匹配、报告核心，Node 和 Android 共享；`poc.mjs` 保留 CLI 入口及既有导出。
- `platform.mjs`：桌面 Node 适配器；不进入 APK。
- `android/mobile/platform.android.mjs`：安卓桥接适配器；仅同步 MD5/UUID、配置摘要和原子存储，联网异步执行。
- `android/mobile/api-engine.mjs`：相同前端调用约定的手机本地状态机，无 HTTP 服务、无 localhost 端口、无云端地址。
- `MainActivity.java`：只允许 APK 自有虚拟 HTTPS 页面访问桥接，拦截外部导航；关闭文件访问、Cookie、第三方页面及明文 HTTP；启动时调用更新检查并调起系统安装器。
- `UpdateManager.java` / `UpdateProvider.java`：读取 GitHub 最新 Release 的 `update.json`、APK 和发布说明，校验 SHA-256，并通过受限 `content://` URI 交给系统安装器。
- `NetworkPolicy.java`：限制到已有只读 HTTPS 路径、RPC 方法；禁重定向，有连接/读取时限及体积上限，不允许任意代理。
- `PhoneStore.java`：位置/结果使用应用私有目录原子文件；本人凭证使用 Android Keystore AES-GCM 加密；禁备份及设备迁移。凭证不能抵御已 root / 被攻陷的手机。
- `ProtocolCrypto.java`：仅保留小蚕请求签名所需的 MD5；退役的 AES/RSA 协议代码已移除。手机凭证独立使用 Keystore AES-GCM。

## 构建

构建不依赖 Gradle、第三方 npm 包或云构建。使用现有 JDK 21 和 Google 官方 SDK 的 Android 36 platform、Build Tools 36.1.0。SDK 工具从 Google 官方 repository 元数据定位并核对归档 SHA-1 后解压；SDK/密钥不进入仓库或 APK。使用 SDK 前应遵守 Google SDK 许可；构建脚本不自动接受许可。

在仓库目录执行 PowerShell（将工具路径改为本人环境）：

```powershell
.\scripts\build-android.ps1 `
  -JavaHome 'D:\JetBrains\PyCharm 2025.3.3\jbr' `
  -PlatformJar 'D:\DevCache\android\platforms-android-36\android-36\android.jar' `
  -BuildTools 'D:\DevCache\android\build-tools-36.1.0\android-16' `
  -SigningKey 'D:\DevCache\android\waimai-local-test.jks'
```

脚本只删除本仓库 `android/build/` 生成目录；打包文件采用显式白名单，不包含 `data/`、`output/`、`.env`、真实位置、本人凭证、旧项目配置或 QA 桥接替身。自用测试密钥默认使用公开的 Android 测试密码，**不适合发行**；正式分发前必须换为安全保存的发行签名并完成验收。

```powershell
npm test
npm run android:assets
```

## 历史：首页加载修复 v0.1.0-test.2（2026-11-06）

- 旧版 `test.1` 存在 Windows AAPT2 产物 ZIP 路径问题：条目是 `assets/www\index.html`，安卓读取的却是 `assets/www/index.html`，因此首页资源不存在并返回 403。签名校验通过不代表资源路径可读。
- 构建现在在签名前将 ZIP 条目规范成正斜杠，并在签名后运行 `scripts/verify-android-apk.ps1`，检查最终 APK 的首页、模块引用、重复/非法路径及私有文件。
- 修复包 `versionCode=2`，沿用原签名；建议直接覆盖安装，**不要先卸载或清除数据**。旧版 `test.1` 不应继续安装。
- 对旧发布包运行门禁会失败；新包通过，16 个前端资源内容与旧包逐字节一致。新增 Windows ZIP 归档回归，覆盖反斜杠、缺首页/模块、空文件、重复条目、缺导入与私有文件。
- 本次全量自动化测试 111/111 通过，无跳过。
- 本次解决的是已复现的归档路径错误。仍未连接安卓设备，不能将 ZIP 检查称为真机首页加载验收。

```powershell
.\scripts\verify-android-apk.ps1 -ApkPath .\android\build\waimai-assistant-standalone-test.apk
```

## 早期构建验证记录与边界（2026-11-06）

- 初版 99 项 Node 测试通过；本次额外加入最终 APK ZIP 门禁回归（Windows 运行，其他系统跳过该 Windows 专用套件）。原有采集/匹配/状态机测试保留。
- JVM 加密交叉测试通过：MD5、AES 与 Node 字节一致、RSA 双向封装/解封装；只使用生成的虚构密钥。
- JVM 网络策略测试通过：只读白名单放行，伪造域名、HTTP、用户信息、端口、路径穿越、fragment、未知方法拒绝。
- APK 构建、对齐及 v2/v3 签名校验通过；这些只证明构建产物有效，**不证明 Android 实际运行可用**。
- 浏览器只验证 APK 内网页内容与 JS 手机状态机；Android 桥接是合成替身。确认演示/试算、搜索、定位拒绝、保存位置、手动查询、冷却、刷新恢复及导出提示；375px 检查无横向溢出，未见浏览器控制台错误。这不是手机截图，也不是原生存储、Keystore 或系统文件选择器的验收。
- **未连接真机，也没有运行安卓模拟器。** 安装、首次启动、原生 JavaScript 桥接、Android 网络和上游出口、真实凭证、GPS/权限、Keystore、旋转/大字体/后台回收以及系统另存为仍待真机验收。不要把现有桌面实测当作手机端实测。
- 原有第三方协议没有官方稳定契约；登录要求、字段缺失或风控仍可能阻止查询，APK 不承诺绕过登录/风控、不承诺返现叠加或实际到账。

本地证据（忽略目录，不提交）：`data/android-regression-tests.txt`、`data/android-build.txt`、`data/android-native-test/results.txt`、`data/android-qa/`。

## 历史：免 Key 当前位置 1.0.1（2026-11-06）

- 用户确认：点击获取当前位置，成功后自动保存，无需再点保存；不自动查询外卖。手机与电脑各自独立运行。
- 手机定位改用 Android 系统 Geocoder（API 33+ 异步，旧版在工作线程执行）取得地址，再复用现有小蚕地址搜索补齐城市及六位行政区划。手机设置不再展示地图 Key，位置表单不再要求手填坐标。
- 查询坐标保留系统当前 WGS84 定位转换后的 GCJ-02 坐标，不将搜索候选坐标冒充当前位置。仅接受 30 秒内、精度 100 米内的定位；行政区划候选必须在转换后的定位 500 米内，附近候选区划冲突则拒绝自动保存。城市还需与项目内置行政区划映射一致，避免矛盾城市写入后续查询。
- 地址识别 30 秒超时；迟到的原生回调仅能完成其对应请求。匹配期间禁止启动查询，用户手动换位置后迟到匹配不能覆盖，落盘失败回滚原位置。
- 系统地址服务、小蚕搜索及网络仍有可用性限制；失败时保留旧位置，提供搜索附近地址备选。未承诺所有手机或所有地点均能一键成功。
- 验证：Node 全量 120/120 通过；Java/DEX 构建、APK 资源门禁及 v2/v3 签名校验通过。浏览器使用合成桥接验证定位成功自动保存/刷新恢复、远距离不匹配、拒绝授权、保存失败、搜索选点后保存；不是 Android 原生或 iQOO 真机证据。
- 尚无已连接真机：iQOO 13 实际 GPS、系统 Geocoder 服务、真实搜索网络及覆盖安装后的端到端查询仍待验收。覆盖安装沿用原测试签名，versionCode=4、versionName=1.0.1；不要先卸载或清除数据。
- 证据在忽略目录：`data/android-location-tests-20261107.txt`、`data/android-location-build-20261107.txt`、`data/android-location-qa/`。

### 发布版本命名

从本次起 GitHub 标签使用 `1.0.1`、`1.0.2`、`1.0.3` 依次递增，与 APK versionName 保持一致；versionCode 独立单调递增以支持覆盖升级。旧标签保留，不重写。1.0.1 仍为未完成真机验收的自用测试版。

## 历史：1.0.2 仓库与遗留代码整理（2026-11-06）

- 首页、产品范围、交接与 QA 说明统一为当前双端／多渠道实现；旧排查与实施记录归档至 [docs/history](../docs/history/README.md)。
- 删除手机界面已不调用的 `/api/location-reverse`、高德 Key 摘要／转发和安卓网络白名单；手机仍用系统定位／Geocoder + 地址搜索。电脑版高德反查继续保留。
- 诊断仍兼容既有字段，手机 `hasAmapKey` 固定为 false；已存状态无需清空或迁移。旧版本已存地图凭证不再读取，用户主动删除全部凭证或清除应用数据才会移除旧数据；本次升级不为此删除用户数据。
- 新版本需重新构建、校验和覆盖安装后生效，README 更新本身不会更新已安装 APK；测试签名与真机未验收边界不变。


## 历史：1.0.3 定位与搜索恢复修复（2026-11-07）

- 定位、地址搜索互斥：等待期间锁住另一操作和查询，避免搜索提前占用共用限流导致定位无法保存。完成后显示短暂冷却；候选地址可立即选中、保存，不受接口冷却阻塞。
- 搜索失败保留已有候选；授权拒绝、空结果及保存失败均可重试，旧位置不会因失败被清空。输入框中的关键词不是已选地址。定位成功仍自动保存，不自动查询活动。
- 黄色部分失败提示、绿色采集范围各自默认折叠，保留风险摘要；同次查询保留展开状态，新查询重新收起。查询完全失败和保存失败不折叠。
- 已发布 GitHub 1.0.3 自用测试版：versionName=1.0.3、versionCode=6，附件含 APK 与 SHA256SUMS.txt；与 1.0.2 签名证书一致，可直接覆盖安装，不要卸载或清除数据。
- 浏览器流程使用合成定位／网络桥接，不代表 iQOO 15 原生 GPS、Geocoder、真实上游查询或真机覆盖安装已验收。

## 历史：1.0.4 库存保留、四组合与有界分页（2026-11-07）

- 小蚕两类各自默认20页、可选10；歪麦最多2页混合类别；0名额与未知名额均参与四种来源组合。可靠ID保持来源和分店边界，只有同名不确认为同店。
- 150/150回归通过；最终APK v2/v3签名、资源和私有文件排除门禁通过，与1.0.3同证书，codeVersion=e6a55d80f659。
- iQOO 15真机、原生桥接／位置／网络／覆盖安装数据保留尚未验收；距离优先仍未打通，不保证全量或返现叠加。
