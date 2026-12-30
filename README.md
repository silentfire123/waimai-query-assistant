<div align="center">

![外卖查询助手 — 跨平台返现，一眼算清。](docs/screenshots/hero-zh.png)

[![Release](https://img.shields.io/github/v/release/silentfire123/waimai-query-assistant?style=flat-square&color=0884dd)](https://github.com/silentfire123/waimai-query-assistant/releases/latest)
![Platform](https://img.shields.io/badge/Platform-Android%20%7C%20Windows%20%7C%20Web-111824?style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-059669?style=flat-square)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-6366f1?style=flat-square)](LICENSE)

**[下载最新版本](https://github.com/silentfire123/waimai-query-assistant/releases/latest)** · [界面预览](#界面预览) · [快速上手](#快速上手) · [更新日志](CHANGELOG.md) · [问题反馈](https://github.com/silentfire123/waimai-query-assistant/issues)

</div>

**外卖查询助手** 是一款开源的本地美团外卖返现查询工具，支持 **Android 手机**、**Windows 桌面小组件** 与 **本地网页版**。按需聚合 **小蚕、晓晓优选与歪麦霸王餐** 的「实付满返 / 固定返」与「比例返」，自动找出跨平台重合门店并试算返后预计净支出。

> [!IMPORTANT]
> **免责声明与使用边界**：本项目为免费开源的**只读查询**工具，仅限个人日常辅助与技术学习，禁止商业套壳售卖、代查收费或高频抓取；与美团、小蚕、晓晓优选、歪麦霸王餐无任何隶属或授权关系。不提供自动报名、自动下单、微信自动登录、代理池绕风控或后台定时轮询。**名单重合不代表返现一定可叠加，金额试算不保证实际到账**；第三方上游接口随时可能变更或限流，本项目按现状（AS-IS）提供。

## 核心功能

| 功能 | 说明 |
| --- | --- |
| 三平台聚合 | 免登录查询小蚕美团满返与赏金比例返，可选配置本人晓晓 `xx-token`、歪麦 `token` 三渠道并发采集，支持随时中止。 |
| 重合判定与试算 | 优先按可靠美团门店 ID 确认同店（无统一 ID 仅完整店名归入待核对），内置返后净支出试算器，自动高亮 **0 元免单 / 倒赚**。 |
| 精准筛选与扩搜 | 支持有余量 / 免评价 / 0 元倒赚 / 收藏筛选、按省钱/返现比例/距离排序、常用搜索词，以及小蚕上游品类与 3 / 5 / 10 公里多点扩搜。 |
| Windows 桌面小组件 | 免安装单文件便携版，支持 **普通 / 置顶 / 贴桌面**、透明度调节、**迷你悬浮球**、系统托盘控制与开机自启。 |
| Android 独立手机端 | 手机本机运行、自动定位与最近地址一键切换、按渠道智能跳转美团 / 小蚕 / 微信、屏幕常亮，内置 **国内镜像免 VPN 自动更新**。 |
| 安全与防封边界 | 数据、收藏与加密令牌仅存本机；内置歪麦 **45 分钟持久化防封硬冷却**、手机端查询前 VPN 防呆提醒与脱敏诊断导出。 |

## 界面预览

以下截图基于真实界面与虚构演示数据截取，不含任何真实地址或个人账号信息。

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/widget-overlap.png" width="400" alt="Windows 桌面小组件与净支出试算"><br><b>Windows 桌面小组件 · 重合门店与净支出试算</b></td>
    <td align="center" width="50%"><img src="docs/screenshots/dark-filter.png" width="400" alt="Sealos 暗色模式与多维筛选"><br><b>Sealos 暗色模式 · 多维筛选与省钱排序</b></td>
  </tr>
  <tr>
    <td align="center" width="50%"><img src="docs/screenshots/query-panel.png" width="400" alt="三渠道查询面板与周边多点扩搜"><br><b>三渠道查询面板 · 上游筛选与周边扩搜</b></td>
    <td align="center" width="50%"><img src="docs/screenshots/android-mobile.png" width="400" alt="Android 独立手机端与一键跳转"><br><b>Android 独立手机端 · 按渠道智能一键跳转</b></td>
  </tr>
</table>

## 快速上手

在 [Latest Release](https://github.com/silentfire123/waimai-query-assistant/releases/latest) 的 **Assets** 中获取最新版发布文件（各版本更新记录见 [CHANGELOG.md](CHANGELOG.md)）：

| 发布文件 | 适用端 | 说明 |
| --- | --- | --- |
| `waimai-assistant-*.apk` | Android 8.0+ | 手机独立版，沿用原签名证书支持无痛覆盖升级 |
| `waimai-assistant-desktop-*-portable.exe` | Windows x64 | 桌面小组件免安装单文件，双击即用 |
| `SHA256SUMS.txt` | 通用 | 校验 APK 与 Windows 便携版文件完整性（`update.json` 仅供安卓更新器读取，手动安装无需下载） |

### Android 手机端

1. **安装与升级**：下载最新版 `waimai-assistant-*.apk` 安装。已安装 `1.0.7` 及以上版本可在启动时或「设置 → 检查更新」直接升级（自 `1.3.3` 起默认优先国内 GitCode 镜像、GitHub 自动兜底，并带 12 小时静默检查节流，日常不开 VPN 即可顺畅更新；`1.0.7 ~ 1.3.2` 旧版首次跨版本升级仍走 GitHub 源）。`1.0.6` 及更早版本请下载后直接覆盖安装，**升级时请勿先卸载或清除应用数据**。
2. **定位与查询**：点击「设置位置 → 获取当前位置」识别即保存，无需地图 Key；也可搜索附近小区/公司并用最近地址胶囊一键切换。手机端默认匿名免配置查询小蚕，右上角「设置」可按需配置晓晓 `xx-token`、歪麦 `token` 或小蚕本人 ID（Android Keystore AES-GCM 本机加密存储）。
3. **贴心防呆与交互**：查询前若开启 VPN 会弹窗提醒避免触发小蚕 403 冷却（支持本次打开不再提醒）；卡片支持星标收藏、超 3km 改址提示、按渠道一键跳转与折叠试算器。需 Android 8.0（API 26+）及 WebView / Chrome 105+，查询期间请保持应用前台。

> 更多安卓安装与自建构建说明见 [android/README.md](android/README.md)，发布与双通道更新校验规范见 [docs/android-updater.md](docs/android-updater.md)。

### Windows 电脑端

- **桌面小组件（推荐）**：直接运行 `waimai-assistant-desktop-*-portable.exe`（数据保存在 `%APPDATA%\waimai-desktop-widget\data`），或在源码目录双击 `启动桌面小组件.bat`。顶栏可拖动窗口、切换 **普通 / 置顶 / 贴桌面**、调透明度、一键缩成 **迷你悬浮球** 或隐藏到托盘；右键托盘图标可开启 **开机自动启动** 或彻底退出。
- **本地网页版（零第三方依赖）**：需 Node.js 22+，根目录无需 `npm install`，执行 `npm start`（或双击 `启动网页版.bat`）后打开 `http://127.0.0.1:8787`；端口占用时可用环境变量 `PORT` 指定其他端口。

## 数据、隐私与安全边界

- **同店严格判定**：可靠美团门店 ID 或同来源可靠 ID 确认为同店；无统一 ID 时仅接受规范化后完整店名一致归入待核对候选，不做模糊猜测，已知不同美团 ID 绝不合并。
- **数据诚实展示**：无名额（库存 0）与名额未知活动均保留比对；未知门槛不当零门槛，缺金额不补零；活动时段仅展示接口返回的北京时间时刻，营业时间不代替活动时段。
- **防封与隐私隔离**：歪麦强制执行 **45 分钟持久化防封硬冷却**（重启不重置，冷却期复用同位置缓存，绝不发歪麦请求）；多点扩搜仅限小蚕；诊断导出仅含脱敏统计，不含地址、名单、凭证或原始响应。
- **敏感信息防护**：`.env`、`data/`、`output/`、`desktop/dist/`、`desktop/node_modules/`、构建缓存与签名私钥均不提交 Git，也不打入安装包。向社区反馈问题时，**请切勿粘贴个人 `token`、`xx-token`、Cookie 或真实家庭住址**。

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

CLI 保留小蚕 1–10 页范围（默认 5），不与网页 / 桌面 / APK 的 10/20 页选项混用。Docker 与私人访问保护配置仅作自托管参考，当前无公共托管服务。

<details>
<summary><b>相关文档与维护入口</b></summary>

- **社区与版本**：[更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [第三方参考与协议边界](THIRD_PARTY.md) · [品牌资源](branding/README.md)
- **安卓专项**：[安卓安装与构建说明](android/README.md) · [安卓内置更新与发布规范](docs/android-updater.md)
- **开发维护**：[产品范围](docs/dev/PRODUCT.md) · [界面约定](docs/dev/DESIGN.md) · [维护交接入口](docs/dev/HANDOFF.md) · [测试验证记录](docs/dev/QA.md) · [业务术语表](docs/dev/GLOSSARY.md) · [历史归档](docs/history/README.md)

</details>

## 致谢与参考

本项目前后端、Android 原生桥接壳及桌面小组件代码均为独立编写，但在各平台接口协议梳理与部分交互思路上参考并受益于以下公开项目，特此致谢：

- [lyrric/xiaochan](https://github.com/lyrric/xiaochan) & [lyrric/xiaocan-front](https://github.com/lyrric/xiaocan-front) · [zhexuan666777888/xiaochan](https://github.com/zhexuan666777888/xiaochan) · [mistfern-labs/xiaocan-sentinel-dual](https://github.com/mistfern-labs/xiaocan-sentinel-dual) · [54tangyuan-creator/-xiaocan](https://github.com/54tangyuan-creator/-xiaocan) · [jichie/xiaocan-monitor](https://github.com/jichie/xiaocan-monitor)

详细协议核对记录与边界说明见 [THIRD_PARTY.md](THIRD_PARTY.md)。

---

本项目独立编写的源代码采用 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 协议开源：可自由使用、学习、修改与分发；若基于本项目修改并对外分发（含重打包 APK、桌面端或二次开发版本），须同步采用 GPLv3 并公开对应源码。

[GPL-3.0](LICENSE) · [品牌资源](branding/) · [更新日志](CHANGELOG.md) · [安全策略](SECURITY.md)
