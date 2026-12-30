# 第三方参考

## 2026-12-30 小蚕比例返 HTTP 401 排查与免登录赏金接口迁移

实测确认小蚕旧比例返接口 `SilkwormFusion / FusionService.GetMeiTuanPromotions` 对匿名请求返回 HTTP 401（空响应体），同期匿名 `FusionService.GetFeedPromotions`（`rebate_type: 2`）仅返回无列表的 `status.code=0`。核对 `mistfern-labs/xiaocan-sentinel-dual`（`XcApi.java`、`Rates.java`）、`zhexuan666777888/xiaochan`、`54tangyuan-creator/-xiaocan` 及 `jichie/xiaocan-monitor` 后，实测证实采用原有微信小程序匿名请求头调用 `SilkwormRcs / SilkwormRcsService.MeituanShangjinGetPoiList`（`lat`/`lng`/`silk_id:0`/`page_pv_id`/`sort_type:0`/`search_word:""`/`app_id:10`）可直接 HTTP 200 返回 `poi_list` 并支持按 `page_pv_id` 连续翻页。同时确认该接口按 `rebate_condition` 区分评价条件（`99`=无需评价、`2`=图文评价、`0`=高比例需核对要求），且不返回门店坐标或距离；未引入登录态提取脚本或账号凭证存储，保持零配置匿名只读边界。

## 2026-12-29 同行更新核对（HTTP 403 精确判封与软冷却思路）

核对 `lyrric/xiaochan` `dev` 分支（`daad5acf26ff6c2d2d5b94a0bb658322a7e9654d`，2026-12-28 新增 `DirectQueryMonitor` / `DirectQueryNotice` 与 `XiaochanHttp.ForbiddenException`）、`lyrric/xiaocan-front` `dev`（仍为 `4d0e0f3`）与 `zhexuan666777888/xiaochan` `main`（仍为 `d13d701`）。本轮未见新的接口路径、请求头、签名或渠道变更；借鉴其「仅凭 HTTP 403 状态码直接判封，不强依赖中文报错正文」与「403 后 10 分钟冷却提示 + 请求数统计」的工程细节，落地到本项目的 `UPSTREAM_WAF` 判定与非阻塞 10 分钟 `xiaochanWaf` 软冷却提示（允许关闭 VPN 后立即手动重试）。未采用服务端后台轮询、SPT 推送或代理池重试。

## 2026-12-24 小蚕满返上游筛选参数实测与接入

核对 `lyrric/xiaochan` `dev` 分支（`9169cdb`、`0783bb6`）与 `lyrric/xiaocan-front` `dev` 分支（`f4719e4`、`4d0e0f3`）。经本机匿名单变量 A/B 实测（2026-12-24 09:15 北京时间，HTTP 200 无 WAF）：`FusionService.GetFeedPromotions` 支持 `quick_filters:[1]`（语义为「此刻可抢」，即同时要求已到开抢时段且有余量，会过滤未到开抢时间及 `left_number` 缺失的条目）与 `store_sub_categories`（`4` 小吃、`10` 饮品、`3` 面包甜点），两者可叠加且两页分页无重叠。据此在桌面网页与 Android 查询设置中作为默认关闭的可选筛选接入，并明确标注仅作用于小蚕满返。未采用代理池重试、随机身份生成或切地址自动查询。

## 2026-12-16 满返分页容量与 WAF 文案参考

核对 `lyrric/xiaochan` `dev` 分支（`231de30`、`a59a535`）与 `lyrric/xiaocan-front` `dev` 分支（`a743bc9`）。经本机匿名单变量实测，`FusionService.GetFeedPromotions` 在 `number=30` 下首屏返回 30 条美团满返，且同会话第二页（`offset=30`）返回 30 条无重叠记录；据此将满返每页数量由 20 提升至 30，并补全 403 中文 WAF 文案（`Web应用防护服务`）识别。未采用随机生成用户 ID、代理池重试或上游筛选过滤。

## 2026-11-17 当前修复：Referer及实测接口组合

请求头参照`lyrric/xiaochan`提交`3eb3bd3db73993345b2548b17a3cf554368553ec`的Referer格式（wx52ae＋8位十六进制后缀）。本机单变量A/B确认旧固定值403、新格式200、旧值复测403；生产每次生成新后缀，未复制作者身份或更改UA。Node和Java HTTPS匿名查询均取得真实数据，具体WAF规则不可见，不承诺永久可用。

该参考的统一feed比例返在本次匿名实测只有status，不能按空列表处理；专用`GetMeiTuanPromotions`返回list/pv_id，因此恢复此生产路径。下节的统一feed迁移为前一阶段记录，已由真实响应纠正；详见[修复证据](docs/waf-recovery-2026-11-17.md)。

## 2026-11-17 前一阶段：比例返 feed 适配（已撤回生产迁移）

本次核对固定参考后端 `a90b9adbd46835aa65cf4a3369f8beddd5bff23b`：比例返已与满返共用 `FusionService.GetFeedPromotions`，使用 `rebate_type:2`、`store_platforms:[1]`、offset/number 和 `page_pv_id`；解析 source 5，并从最后一个含活动的条目取得下一页游标。当前源码已同步这些公开协议字段；保留满返 source 2、稳定查询会话、匿名／本人标识边界和 WAF 停止机制。不复制作者固定用户 ID、随机身份、随机 UA/Referer 或代理重试。无新增依赖。

协议版本仍为 `3.21.7.82`。匿名单页实测仍为 WAF 403，未取得新协议线上业务响应；离线回归不证明恢复真实可用性。下文为各历史阶段的核对记录，详见 [当前排查](docs/diagnosis-xiaochan-2026-11-17.md)。

小蚕接口协议参照以下公开项目读取并核对（2026-11-04）：

- 项目：https://github.com/lyrric/xiaochan
- 协议参考：https://github.com/lyrric/xiaochan/blob/main/src/main/java/io/github/xiaocan/http/XiaochanHttp.java

本项目的 Node.js / Android / 桌面端实现为独立工程编写，仅参考了上述公开项目整理出的第三方 HTTP 接口请求字段、方法名与单位含义，未复制作者账号标识，未打包其 Java 客户端或微信凭证。本项目自有源码已采用 [GNU GPL v3.0](LICENSE) 开源；开源许可仅覆盖本项目独立编写的代码，不代替对上游参考或各第三方平台服务条款的核对。接口随时可能变动，不提供长期可用性保证。

## 2026-11-06 新渠道参考

再次核对 lyrric/xiaochan 远端 HEAD/main 固定为 7e2db82ad6095701889255b8994b4823b5ddab05；WmmtHttp.java 为歪麦字段、动态密钥和游标契约参考。协议使用公开固定签名参数，不包含作者身份。`cities.json` 为基于国家公开行政区划编码整理的区县到城市映射（早期参考该快照中的 `city-code.json` 并修正了部分区划归属），不保证行政区划现势性；手机自动保存会用该表交叉核对搜索返回的城市，矛盾或缺失时保留原位置；该校验不等于官方现势区划核验。许可和平台条款边界仍同上；本轮没有添加 npm 依赖。

已纠正固定参考中咸阳部分区县被置于省直属层的问题：610402/403/422–431（已有代码项）归咸阳市；其余已收录辖区按固定提取表查城市，不按代码前缀猜测未收录辖区。该修复不宣称整份行政映射为官方最新。Docker 基础镜像来自 nodejs/docker-node 官方发布系列，远端 HEAD 于 2026-11-06 核对为 4730c96eda1aefbf7b952fd725d6b37e9e531a8c；Docker daemon 不可用，尚未完成容器构建验收。

## Android test build (2026-11-06)

The standalone test APK uses the Android framework and a local JDK/Google Android SDK build toolchain, not an embedded Node runtime or bundled third-party JavaScript libraries. SDK tools are not redistributed. Protocol cryptography remains compatibility code for the previously documented upstream; see android/README.md for legacy-crypto limits and device-validation gaps.
Official toolchain references: https://developer.android.com/tools and https://developer.android.com/studio . The APK asset packer uses an explicit public-source allowlist. No private credentials, cached results, SDK archives, test fixtures, or signing keys are included.

## 2026-11-07 筛选、排序、分页与展示对照

重新用 `git ls-remote` 核对参考后端main仍为 `7e2db82ad6095701889255b8994b4823b5ddab05`，README关联前端main为 `53f9ade65a1a5eadb05bbd5d9848ee49611234b4`。阅读了HTTP、Controller、DTO／VO、Service到HomeView的真实调用链；参考界面未启动运行，不称效果验收。特别注意：排序控件隐藏、`sort:1`无距离值域证明、“可抢/全部”开关不证明实际服务端过滤、零库存显示不能代替未知状态、参考解析漏source2不照搬。固定源码链接和单变量匿名观察详见 [本轮实施记录](docs/overlap-coverage-implementation-2026-11-07.md)。不新增依赖、不使用参考作者身份／硬编码地点／代理重试或结果截断策略。
