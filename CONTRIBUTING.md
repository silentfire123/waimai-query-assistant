# 贡献指南（Contributing）

欢迎提交 Issue 反馈问题、提出改进建议或发起 Pull Request！在参与贡献前，请先花一分钟了解本项目的核心边界与开发约定。

## 项目边界（提交 PR 前请确认）

为保障用户账号安全与项目合规，以下功能**不在本项目接受范围内**：
- 自动报名、自动抢单、自动下单或模拟下单操作；
- 后台定时轮询、常驻监控推送或绕过风控的代理池 / 随机身份生成；
- 自动提取微信登录态、内置硬编码账号或凭证共享功能；
- 放宽歪麦 45 分钟持久化防封冷却、放宽 Android `NetworkPolicy` 只读白名单或关闭安全限制。

## 本地开发与验证

环境要求：**Node.js 22+**（根目录保持零第三方 npm 依赖）。

```powershell
# 1. 运行全量单元测试
npm test

# 2. 同步并检查 Android 公开前端资源白名单
npm run android:assets

# 3. 运行离线演示 PoC（不发真实网络请求）
node poc.mjs --demo

# 4. 如修改了 desktop/ 桌面小组件，请额外运行烟测
cd desktop
npm install
npx electron . --smoke-test
```

如果你修改了 `android/` 下的 Java 源码，请同步运行 `android/test/NativeSelfTest.java` 或参考 [android/README.md](android/README.md) 完成构建与 APK 门禁校验。

## 提交与隐私要求

1. **严禁提交任何敏感数据**：不要提交 `.env`、`data/`、`output/`、抓包原始响应、个人 `token` / `xx-token`、真实定位坐标或签名密钥 `.jks`。
2. **保持小步清晰提交**：建议遵循约定式提交前缀（如 `feat:`、`fix:`、`docs:`、`test:`、`chore:`），并在 PR 描述中说明改动动机与验证方式。
3. **开发文档参考**：修改核心逻辑、视觉样式或打包白名单前，建议先阅读 [产品范围](docs/dev/PRODUCT.md)、[界面约定](docs/dev/DESIGN.md) 与 [维护交接入口](docs/dev/HANDOFF.md)。

## 开源协议

向本项目提交的贡献代码默认依据仓库的 [GNU GPL v3.0](LICENSE) 协议授权开源。
