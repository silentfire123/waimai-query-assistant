# 外卖查询助手

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/silentfire123/waimai-query-assistant)](https://github.com/silentfire123/waimai-query-assistant/releases/latest)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933.svg)](package.json)
[![Platform](https://img.shields.io/badge/Platform-Android%20%7C%20Windows%20%7C%20Web-0884dd.svg)](#下载与使用)

在 **Android 手机**或 **Windows 电脑（独立桌面小组件 / 本地网页版）** 上按需查询**小蚕、晓晓优选与歪麦霸王餐**的美团餐饮外卖「实付满返 / 固定返」与「比例返」，自动找出跨平台重合门店并试算返后预计净支出。

> **免责声明与使用边界**
> - 本项目为免费开源工具，**仅限个人日常辅助查询与技术学习交流**，禁止用于任何商业化套壳售卖、代查收费或高频恶意抓取。
> - 本项目与美团、小蚕、晓晓优选、歪麦霸王餐等平台均**无任何隶属、授权或合作关系**。
> - 全程仅做**只读查询**，不提供自动报名、自动下单、微信自动登录、代理池绕风控或后台定时轮询。
> - **名单重合不代表返现可以叠加，金额试算不保证实际到账**；第三方上游接口随时可能变更或限流，本项目按现状（AS-IS）提供，不承诺全量覆盖或长期可用。

---

## 当前版本

**[v1.3.3](https://github.com/silentfire123/waimai-query-assistant/releases/tag/1.3.3)**（Android `versionCode=22`，完整版本演进见 [CHANGELOG.md](CHANGELOG.md)）

- **安卓国内镜像免 VPN 自动更新**：内置更新器升级为**国内 GitCode 镜像优先 + GitHub 官方源自动兜底**双通道（清单与 APK 均受严格域名白名单、SHA-256 及同签名证书双层校验保护），并新增 GitHub Actions 自动同步镜像流水线，日常不开 VPN 即可顺畅更新。
- **启动检查 12 小时节流 + 查询前 VPN 防呆弹窗**：启动静默检查成功后 12 小时内不再重复请求（设置页手动「检查更新」仍实时检查）；手机端点击「查询重合商家」前若检测到开启 VPN，将弹窗提醒全局代理易触发小蚕 403 冷却，并支持「本次打开不再提醒」方便规则分流用户。
- **三平台聚合与体验增强**：免登录小蚕美团赏金比例返 + 满返、晓晓优选与歪麦霸王餐聚合、双端 `/api/prefs` 统一持久化、轻量 `/api/status` 轮询、三渠道并发采集与随时中止、Android 屏幕常亮与智能跳转、Windows 独立桌面小组件。

---

## 下载与使用

在 [Latest Release](https://github.com/silentfire123/waimai-query-assistant/releases/latest) 中获取发布文件：

- **Android 手机端**：`waimai-assistant-1.3.3.apk`
  - 已安装 `1.0.7 ~ 1.3.2` 的设备可在启动时或「设置 → 检查更新」升级（升级至 `1.3.3` 这一次仍走旧版 GitHub 源；**升级到 `1.3.3` 后**，后续版本默认优先国内 GitCode 镜像，无需开启 VPN 即可自动检查与下载）；
  - `1.0.6` 及更早版本请下载后直接覆盖安装；
  - 为保障老用户无痛覆盖升级，发布包继续沿用原有签名证书，**升级时请勿先卸载或清除应用数据**。
- **Windows 桌面小组件**：`waimai-assistant-desktop-1.3.3-portable.exe`（免安装单文件，双击即用）。
- **校验与更新清单**：`SHA256SUMS.txt` 用于校验 APK 与 Windows 便携版哈希；`update.json` 供安卓内置更新器读取，手动安装无需下载。

> 更多安卓安装与自建构建说明见 [android/README.md](android/README.md)，发布规范见 [docs/android-updater.md](docs/android-updater.md)。

### 电脑端

#### 方式一：Windows 桌面小组件（推荐）

- **直接用成品**：从 Release 下载 `waimai-assistant-desktop-1.3.3-portable.exe` 双击运行（本机数据保存在 `%APPDATA%\waimai-desktop-widget\data`）。
- **源码目录内启动**：双击 `启动桌面小组件.bat`（优先拉起 `desktop/dist/` 下已打包成品，未打包时自动运行 `desktop/` 下的 Electron）。
- **快捷操作**：
  - 顶栏可拖动窗口、切换 **普通 / 置顶 / 贴桌面**、滑块调透明度、一键缩成 **迷你悬浮球** 或隐藏到托盘；
  - 右键系统托盘图标可展开/隐藏窗口、切换悬浮球/透明度、开启 **开机自动启动** 或彻底退出。

#### 方式二：本地网页版（零第三方依赖）

需要 Node.js 22+，根目录无需 `npm install`：

```powershell
npm start
# Windows 也可双击 启动网页版.bat
```

浏览器打开 `http://127.0.0.1:8787`。端口被占用时可设置环境变量 `PORT` 换端口，不覆盖已有服务。

### 手机端（Android 独立版）

- 手机独立运行，电脑关机不影响；查询活动与地址搜索仍需联网。位置、收藏与结果保存在本机，不跨设备同步。
- **定位与选点**：设置位置 → 获取当前位置，识别成功即自动保存，不需要地图 Key 或手填坐标；也可搜索附近小区/公司选点保存，并支持最近地址胶囊一键切换。
- **渠道令牌（可选）**：默认匿名免配置查询小蚕；可在右上角「设置」中按需配置本人的晓晓 `xx-token`、歪麦 `token` 或小蚕本人 ID，经 Android Keystore AES-GCM 加密存本机，不回显、不进诊断。
- **查询选项**：小蚕满返与比例返各自最多 10 / 20 页（默认 20 页），可选小蚕满返上游「仅拉此刻可抢」与子品类筛选（小吃 / 饮品 / 面包甜点），以及小蚕周边 3 / 5 / 10 公里多点扩搜。
- **卡片交互**：支持星标收藏、「去美团」「去小蚕 / 去微信」按渠道智能一键跳转、复制完整店名、超 3km 改址提示，以及折叠式返后净支出计算器（自动标出 **0 元免单 / 倒赚**）。
- **系统要求**：Android 8.0（API 26+）及 Android System WebView / Chrome 105+。查询期间保持应用前台，被系统回收可能中断，已保存结果保留。

---

## 名单、隐私与安全边界

- **同店判定**：可靠美团门店 ID 或同来源可靠 ID 确认为同店；无统一 ID 时仅接受规范化后完整店名一致的门店归入待核对候选，不做模糊猜测，已知不同美团 ID 绝不合并。
- **数据诚实展示**：无名额（库存 0）与名额未知活动均保留比对；未知门槛不当零门槛，缺金额不补零；活动时段仅展示接口返回的北京时间时刻，营业时间不代替活动时段。
- **防封与隐私隔离**：歪麦强制执行 **45 分钟持久化防封硬冷却**（重启不重置，冷却期复用同位置缓存，绝不发歪麦请求）；多点扩搜仅限小蚕；诊断导出仅含脱敏统计，不含地址、名单、凭证或原始响应。
- **安全与敏感文件防护**：`.env`、`data/`、`output/`、`desktop/dist/`、`desktop/node_modules/`、构建缓存与签名私钥不提交 Git，也不打入安装包或 APK。向社区反馈问题时，**请切勿粘贴个人 `token`、`xx-token`、Cookie 或真实家庭住址**。

---

## 开发、打包与文档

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

CLI 保留原来的小蚕 1–10 页范围（默认 5），不与网页 / 桌面 / APK 的 10/20 页选项混用。Docker 与私人访问保护配置仅作自托管参考，当前无公共托管服务。

### 相关文档

- **社区与版本**：[更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [第三方参考与协议边界](THIRD_PARTY.md)
- **安卓专项**：[安卓安装与构建说明](android/README.md) · [安卓内置更新与发布规范](docs/android-updater.md)
- **开发维护文档**：[产品范围](docs/dev/PRODUCT.md) · [界面约定](docs/dev/DESIGN.md) · [维护交接入口](docs/dev/HANDOFF.md) · [测试验证记录](docs/dev/QA.md) · [业务术语表](docs/dev/GLOSSARY.md) · [历史归档](docs/history/README.md)

---

## 致谢与参考（Acknowledgments）

本项目前后端、Android 原生桥接壳及桌面小组件代码均为独立编写，但在各平台接口协议梳理与部分交互思路上参考并受益于社区中多位同行的公开项目，特此致谢：

- [lyrric/xiaochan](https://github.com/lyrric/xiaochan) & [lyrric/xiaocan-front](https://github.com/lyrric/xiaocan-front)
- [zhexuan666777888/xiaochan](https://github.com/zhexuan666777888/xiaochan)
- [mistfern-labs/xiaocan-sentinel-dual](https://github.com/mistfern-labs/xiaocan-sentinel-dual)
- [54tangyuan-creator/-xiaocan](https://github.com/54tangyuan-creator/-xiaocan)
- [jichie/xiaocan-monitor](https://github.com/jichie/xiaocan-monitor)

详细的协议核对记录与边界说明见 [THIRD_PARTY.md](THIRD_PARTY.md)。

---

## 开源协议（License）

本项目独立编写的源代码采用 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 协议开源。

- 你可以自由使用、学习、修改和分发本项目代码；
- 如果你基于本项目代码修改并对外分发（包括重新打包 APK、桌面客户端或二次开发版本），须同步采用 GPLv3 协议并公开对应源代码；
- 本项目按「现状（AS-IS）」提供，不附带任何明示或暗示的担保。
