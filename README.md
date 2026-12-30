# 外卖查询助手

在**安卓手机**或 **Windows 电脑（独立桌面小组件 / 本地网页版）** 上按需查询**小蚕、晓晓优选与歪麦霸王餐**的美团餐饮外卖「实付满返 / 固定返」与「比例返」，自动找出跨平台重合门店并试算返后预计净支出。

只读查询，不自动报名、不下单、不做后台定时轮询。名单重合不代表返现可以叠加，金额试算不保证到账。

## 当前版本

**[1.3.2 自用测试版](https://github.com/silentfire123/waimai-query-assistant/releases/tag/1.3.2)（`versionCode=21`）**

本版本核心升级与修复：

- **修复小蚕比例返 HTTP 401 失效（重点）**：上游对旧比例返接口 `FusionService.GetMeiTuanPromotions` 收紧登录校验导致匿名返回 401；本版本将小蚕比例返切换至免登录的美团赏金列表接口 `SilkwormRcsService.MeituanShangjinGetPoiList`（继续零配置匿名查询，无需抓包或登录态），同步更新安卓 `NetworkPolicy` 白名单。
- **校准比例返评价条件与多点扩搜边界**：新接口评价条件优先读取 `rebate_condition`（`99` 为无需评价、`2` 为图文评价、`0` 标为需核对评价要求，避免把高比例有要求档位误判为免评价）；针对新接口不返回门店坐标/距离的特性，在 3/5/10 公里多点扩搜下按配对满返距离判定重合门店并保留中心点比例返结果。
- **延续 1.3.1 既有能力**：双端 `/api/prefs` 统一持久化、轻量 `/api/status` 轮询、三渠道并发采集与中止取消、小蚕 403 软冷却与 VPN 检测、Android 屏幕常亮/智能跳转/暗色弹窗，以及 Windows 独立桌面小组件。

### Release 下载与升级

在 [1.3.2 Release Assets](https://github.com/silentfire123/waimai-query-assistant/releases/tag/1.3.2) 中获取：

- **Android 手机端**：`waimai-assistant-1.3.2.apk`（**已安装 1.0.7 ~ 1.3.1 的设备可在启动时或「设置 → 检查更新」直接升级**，需可访问 GitHub 的网络；1.0.6 及更早版本请手动覆盖安装，沿用原测试签名，不要先卸载或清除应用数据）。
- **Windows 桌面小组件**：`waimai-assistant-desktop-1.3.2-portable.exe`（免安装单文件，双击即用）。
- **校验与更新清单**：`SHA256SUMS.txt` 用于校验 APK 与 Windows 便携版哈希；`update.json` 供安卓 App 内置更新器读取，手动安装无需下载。

> 构建与合成测试不等于真机安装验收。安装与构建说明见 [安卓说明](android/README.md)，发布规范见 [更新发布指南](docs/android-updater.md)。

## 电脑端使用

### 方式一：Windows 桌面小组件（推荐）

- **直接用成品**：从 Release 下载 `waimai-assistant-desktop-1.3.2-portable.exe` 双击运行（本机数据保存在 `%APPDATA%\waimai-desktop-widget\data`）。
- **源码目录内启动**：双击 `启动桌面小组件.bat`（优先拉起 `desktop/dist/` 下已打包成品，未打包时自动运行 `desktop/` 下的 Electron）。
- **小组件快捷操作**：
  - 顶栏可拖动窗口、切换 **普通 / 置顶 / 贴桌面**、滑块调透明度、一键缩成 **迷你悬浮球** 或隐藏到托盘；
  - 右键系统托盘图标可展开/隐藏窗口、切换悬浮球/透明度、开启 **开机自动启动** 或彻底退出。

### 方式二：本地网页版（零第三方依赖）

需要 Node.js 22+，根目录无需 `npm install`：

```powershell
npm start
# 或双击 启动网页版.bat
```

浏览器打开 `http://127.0.0.1:8787`。端口被占用时可设置 `PORT` 换端口，不覆盖已有服务。

## 手机端使用

- 手机独立运行，电脑关机不影响；查询活动与地址搜索仍需联网。位置、收藏与结果保存在本机，不跨设备同步。
- **定位与选点**：设置位置 → 获取当前位置，识别成功即保存，不需要地图 Key 或手填坐标；也可搜索附近小区/公司选点保存，并支持最近地址胶囊一键切换。
- **渠道令牌**：默认匿名查小蚕；可在右上角「设置」中按需配置本人的晓晓 `xx-token`、歪麦 `token` 或小蚕本人 ID，经 Android Keystore AES-GCM 加密存本机，不回显、不进诊断。
- **查询选项**：小蚕满返与比例返各自最多 10 / 20 页（默认 20 页），可选小蚕满返上游「仅拉此刻可抢」与子品类筛选（小吃 / 饮品 / 面包甜点），以及小蚕周边 3 / 5 / 10 公里多点扩搜。
- **卡片交互**：支持星标收藏、「去美团」「去小蚕 / 去微信」按渠道智能一键跳转、复制完整店名、超 3km 改址提示，以及折叠式返后净支出计算器（自动标出 **0 元免单 / 倒赚**）。
- 要求 Android 8.0 / API 26+ 和 Android System WebView / Chrome 105+。查询期间保持应用前台，被系统回收可能中断，已保存结果保留。

## 名单、隐私与安全边界

- **同店判定**：可靠美团门店 ID 或同来源可靠 ID 确认为同店；无统一 ID 时仅接受规范化后完整店名一致的门店归入待核对候选，不做模糊猜测，已知不同美团 ID 绝不合并。
- **数据诚实展示**：无名额（库存 0）与名额未知活动均保留比对；未知门槛不当零门槛，缺金额不补零；活动时段仅展示接口返回的北京时间时刻，营业时间不代替活动时段。
- **防封与隐私隔离**：歪麦强制执行 **45 分钟持久化防封硬冷却**（重启不重置，冷却期复用同位置缓存，绝不发歪麦请求）；多点扩搜仅限小蚕；诊断导出仅含脱敏统计，不含地址、名单、凭证或原始响应。
- `.env`、`data/`、`output/`、`desktop/dist/`、`desktop/node_modules/`、构建缓存与签名私钥不提交 Git，也不打入安装包或 APK。

## 开发与打包

```powershell
# 根目录：运行全部单元测试、同步安卓前端资源、运行演示 PoC
npm test
npm run android:assets
node poc.mjs --demo

# Windows 桌面小组件（位于 desktop/ 子目录，不影响根目录零依赖）
cd desktop
npm install
npm start                # 启动桌面小组件开发预览
npm run pack:portable    # 打包 Windows 免安装便携版 .exe
```

CLI 保留原来的小蚕 1–10 页范围（默认 5），不与网页 / 桌面 / APK 的 10/20 页选项混用。

- [PRODUCT.md](PRODUCT.md)：当前产品范围。
- [DESIGN.md](DESIGN.md)：界面与视觉约定。
- [HANDOFF.md](HANDOFF.md)：接续入口与维护规则。
- [QA.md](QA.md)：验证结果及缺口。
- [THIRD_PARTY.md](THIRD_PARTY.md)：参考协议与许可边界。
- [GLOSSARY.md](GLOSSARY.md)：业务术语。
- [历史记录](docs/history/README.md)：旧多渠道需求与验收，仅作追溯。

Docker 和私人访问保护代码不代表云端已部署。当前无已验收的零成本云服务，也不提供叠加到账、全量覆盖或平台长期可用保证。
