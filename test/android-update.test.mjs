import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const read=relative=>fs.readFile(path.join(root,relative),'utf8');

test('安卓更新入口：双源镜像优先、12小时节流、双按钮弹窗、安装权限和安全 APK URI 均存在',async()=>{
 const [manifest,activity,manager,provider,crypto,upstream,syncWorkflow]=await Promise.all([
  read('android/app/src/main/AndroidManifest.xml'),
  read('android/app/src/main/java/local/waimai/assistant/MainActivity.java'),
  read('android/app/src/main/java/local/waimai/assistant/UpdateManager.java'),
  read('android/app/src/main/java/local/waimai/assistant/UpdateProvider.java'),
  read('android/app/src/main/java/local/waimai/assistant/ProtocolCrypto.java'),
  read('android/app/src/main/java/local/waimai/assistant/Upstream.java'),
  read('.github/workflows/sync-mirror.yml'),
 ]);
 assert.match(activity,/web\.loadUrl\(ORIGIN\+"\/"\);checkForUpdate\(\)/);
 assert.match(activity,/UpdateManager\.shouldAutoCheck\(this\)/);
 assert.match(activity,/UpdateManager\.markAutoCheckCompleted\(MainActivity\.this\)/);
 assert.match(activity,/setNegativeButton\("暂不更新"/);
 assert.match(activity,/setPositiveButton\("立即更新"/);
 assert.match(activity,/Intent\.ACTION_VIEW/);
 assert.doesNotMatch(activity,/ACTION_INSTALL_PACKAGE/);
 assert.doesNotMatch(activity,/ProgressDialog/);
 assert.match(activity,/ProgressBar/);
 assert.match(activity,/dismissUpdateProgress\(\)/);
 assert.match(activity,/手机操作数据过大，请稍后重试/);
 assert.match(activity,/当前手机操作较多，请稍后重试/);
 assert.match(activity,/vpn-confirm-modal/);
 assert.match(manifest,/REQUEST_INSTALL_PACKAGES/);
 assert.match(manifest,/android:name="\.UpdateProvider"/);
 assert.match(manager,/raw\.gitcode\.com/);
 assert.match(manager,/GITCODE_MIRROR_BRANCH="update-mirror"/);
 assert.match(manager,/file-cdn\.gitcode\.com/);
 assert.match(manager,/releases\/latest\/download\/update\.json/);
 assert.match(manager,/AUTO_CHECK_INTERVAL_MS=12L\*60L\*60L\*1000L/);
 assert.match(manager,/static boolean shouldAutoCheck\(long lastCheckedMs,long nowMs\)/);
 assert.match(manager,/static String\[\] manifestUrls\(\)\{return new String\[\]\{MIRROR_MANIFEST,GITHUB_MANIFEST\};\}/);
 assert.match(manager,/versionCode/);
 assert.match(manager,/AtomicBoolean downloading/);
 assert.match(manager,/compareAndSet\(false,true\)/);
 assert.match(manager,/MessageDigest\.getInstance\("SHA-256"\)/);
 assert.match(manager,/APK 校验失败/);
 assert.match(manager,/verifyApkSignature/);
 assert.match(manager,/GET_SIGNING_CERTIFICATES/);
 assert.match(manager,/GET_SIGNATURES/);
 assert.match(manager,/APK 签名与当前安装版本不一致/);
 assert.match(manager,/path\.startsWith\("\/"\+REPOSITORY\+"\/releases\/"\)/);
 assert.match(manager,/path\.startsWith\("\/"\+GITCODE_REPOSITORY\+"\/releases\/download\/"\)/);
 assert.match(manager,/path\.startsWith\("\/"\+GITCODE_REPOSITORY\+"\/raw\/"\+GITCODE_MIRROR_BRANCH\+"\/"\)/);
 assert.match(manager,/release-assets\.githubusercontent\.com/);
 assert.match(manager,/text\/html/);
 assert.match(manager,/void upToDate\(String currentVersion\)/);
 assert.match(manager,/SocketTimeoutException/);
 assert.match(manager,/检查更新超时（国内镜像与 GitHub 均未响应）/);
 assert.match(manager,/检查更新失败（国内镜像与 GitHub 均不可达）/);
 assert.match(activity,/当前版本："\+currentVersion\(\)/);
 assert.match(activity,/checkUpdate\.setText\("检查更新"\)/);
 assert.match(activity,/当前已是最新版本/);
 assert.match(provider,/openFile\(Uri uri/);
 assert.match(crypto,/AES\/CBC\/PKCS5Padding/);
 assert.match(crypto,/AES\/ECB\/PKCS5Padding/);
 assert.match(crypto,/RSA\/ECB\/PKCS1Padding/);
 assert.match(upstream,/encrypt-key/);
 assert.match(upstream,/xx-token/);
 assert.match(upstream,/WM_TOKEN/);
 assert.match(syncWorkflow,/GITCODE_TOKEN/);
 assert.match(syncWorkflow,/update-mirror/);
 assert.match(syncWorkflow,/sha256sum/);
 assert.match(syncWorkflow,/raw\.gitcode\.com/);
});
