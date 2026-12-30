package local.waimai.assistant;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public class NativeSelfTest {
 static void check(boolean value,String label){if(!value)throw new AssertionError(label);System.out.println("PASS "+label);}
 public static void main(String[] args) throws Exception {
  check(ProtocolCrypto.md5("abc").equals("900150983cd24fb0d6963f7d28e17f72"),"MD5 header signature");
  check(ProtocolCrypto.sha256Hex("abc").equals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"),"SHA-256 fingerprint");

  // AES-256-CBC (Xiaoxiao) roundtrip
  String cbcKey="0123456789abcdef0123456789abcdef",cbcIv="abcdef0123456789";
  Cipher encCbc=Cipher.getInstance("AES/CBC/PKCS5Padding");
  encCbc.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(cbcKey.getBytes(StandardCharsets.UTF_8),"AES"),new IvParameterSpec(cbcIv.getBytes(StandardCharsets.UTF_8)));
  String cbcCipher=Base64.getEncoder().encodeToString(encCbc.doFinal("{\"ok\":true,\"name\":\"晓晓\"}".getBytes(StandardCharsets.UTF_8)));
  check("{\"ok\":true,\"name\":\"晓晓\"}".equals(ProtocolCrypto.aesCbcDecrypt(cbcCipher,cbcKey,cbcIv)),"AES-256-CBC decrypt (Xiaoxiao)");

  // AES-ECB (Waimai) roundtrip
  String ecbKey="asdf545asdf4545d";
  String ecbCipher=ProtocolCrypto.aesEcbEncrypt("{\"city\":\"西安市\"}",ecbKey);
  check("{\"city\":\"西安市\"}".equals(ProtocolCrypto.aesEcbDecrypt(ecbCipher,ecbKey)),"AES-ECB encrypt/decrypt (Waimai)");

  // RSA (Waimai) roundtrip with ephemeral test keypair
  KeyPairGenerator kpg=KeyPairGenerator.getInstance("RSA");kpg.initialize(1024);KeyPair kp=kpg.generateKeyPair();
  String pubPem="-----BEGIN PUBLIC KEY-----\n"+Base64.getEncoder().encodeToString(kp.getPublic().getEncoded())+"\n-----END PUBLIC KEY-----";
  String privPem="-----BEGIN PRIVATE KEY-----\n"+Base64.getEncoder().encodeToString(kp.getPrivate().getEncoded())+"\n-----END PRIVATE KEY-----";
  String rsaCipher=ProtocolCrypto.rsaEncrypt("dGVzdC1hZXMta2V5",pubPem);
  check("dGVzdC1hZXMta2V5".equals(ProtocolCrypto.rsaDecrypt(rsaCipher,privPem)),"RSA encrypt/decrypt (Waimai)");

  NetworkPolicy.check("https://gw.xiaocantech.com/rpc","POST","FusionService.GetFeedPromotions");
  NetworkPolicy.check("https://gw.xiaocantech.com/rpc","POST","SilkwormRcsService.MeituanShangjinGetPoiList");
  NetworkPolicy.check("https://gw.xiaocantech.com/rpc","POST","SilkwormLbsService.Suggestion");
  NetworkPolicy.check("https://xxyx-client-api.xiaoxiaoyouxuan.com/client/index/task/list/v2?page=1&limit=20","GET","");
  NetworkPolicy.check("https://fz-gateway.waimaimingtang.com/api/api/v2/index/newServiceConfig","POST","");
  NetworkPolicy.check("https://wmapp-api-v2.waimaimingtang.com/api/bwc/waimaimt-web-bwc/shopIndex/getShopList","POST","");
  check(true,"exact 3-channel read-only upstream paths allowed");

  boolean mapBlocked=false;try{NetworkPolicy.check("https://restapi.amap.com/v3/geocode/regeo?key=test","GET","");}catch(SecurityException e){mapBlocked=true;}check(mapBlocked,"removed map-key upstream blocked");
  for(String url:new String[]{"http://gw.xiaocantech.com/rpc","https://gw.xiaocantech.com.evil.test/rpc","https://gw.xiaocantech.com@evil.test/rpc","https://gw.xiaocantech.com:444/rpc","https://gw.xiaocantech.com/rpc/../rpc","https://gw.xiaocantech.com/rpc?x=1","file:///data/data/private","https://127.0.0.1/rpc","https://gw.xiaocantech.com/rpc#fragment","https://xxyx-client-api.xiaoxiaoyouxuan.com/client/order/create","https://wmapp-api-v2.waimaimingtang.com/api/bwc/order/submit"}){boolean blocked=false;try{NetworkPolicy.check(url,"POST","FusionService.GetFeedPromotions");}catch(Exception e){blocked=true;}check(blocked,"blocked URL "+url);}
  boolean xxPostBlocked=false;try{NetworkPolicy.check("https://xxyx-client-api.xiaoxiaoyouxuan.com/client/index/task/list/v2","POST","");}catch(SecurityException e){xxPostBlocked=true;}check(xxPostBlocked,"Xiaoxiao POST blocked");
  boolean blocked=false;try{NetworkPolicy.check("https://gw.xiaocantech.com/rpc","POST","CreateOrder");}catch(Exception e){blocked=true;}check(blocked,"order/other RPC methods blocked");

  check(UpdateManager.compareVersions("1.0.10","1.0.9")>0,"compareVersions 1.0.10 > 1.0.9");
  check(UpdateManager.compareVersions("v1.0.10","1.0.10")==0,"compareVersions v1.0.10 == 1.0.10");
  check(UpdateManager.compareVersions("1.0.9","1.0.10")<0,"compareVersions 1.0.9 < 1.0.10");
  check(UpdateManager.compareVersions("1.1.0","1.0.99")>0,"compareVersions 1.1.0 > 1.0.99");
  check(UpdateManager.compareVersions("bad","1.0.9")==0,"compareVersions invalid returns 0");

  String validSha="0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  check(validSha.equals(UpdateManager.normalizeDigest("SHA256:"+validSha.toUpperCase())),"normalizeDigest strips prefix and lowercases");
  check(UpdateManager.normalizeDigest("not-a-sha")==null,"normalizeDigest rejects invalid");
  check(UpdateManager.normalizeDigest(null)==null,"normalizeDigest rejects null");

  String[] manifests=UpdateManager.manifestSources();
  check(manifests.length==2&&manifests[0].equals(UpdateManager.GITCODE_LATEST_API)&&manifests[1].equals(UpdateManager.GITHUB_MANIFEST),"manifestSources prioritizes domestic GitCode Release before GitHub");

  long twelveHours=12L*60L*60L*1000L;
  check(UpdateManager.AUTO_CHECK_INTERVAL_MS==twelveHours,"AUTO_CHECK_INTERVAL_MS is 12 hours");
  check(UpdateManager.shouldAutoCheck(0L,1_700_000_000_000L),"shouldAutoCheck allows first check");
  check(!UpdateManager.shouldAutoCheck(1_700_000_000_000L,1_700_000_000_000L+twelveHours-1L),"shouldAutoCheck skips within 12h window");
  check(UpdateManager.shouldAutoCheck(1_700_000_000_000L,1_700_000_000_000L+twelveHours),"shouldAutoCheck allows at exact 12h boundary");
  check(UpdateManager.shouldAutoCheck(1_700_000_000_000L,1_699_000_000_000L),"shouldAutoCheck handles backward clock skew");

  check(UpdateManager.allowedDownloadUrl("https://github.com/"+UpdateManager.REPOSITORY+"/releases/latest/download/waimai-assistant-1.1.0.apk"),"allowedDownloadUrl allows repo release");
  check(UpdateManager.allowedDownloadUrl("https://release-assets.githubusercontent.com/github-production-release-asset/1?sig=ok"),"allowedDownloadUrl allows release-assets CDN");
  check(UpdateManager.allowedDownloadUrl(UpdateManager.GITCODE_LATEST_API),"allowedDownloadUrl allows GitCode latest release API");
  check(UpdateManager.allowedDownloadUrl("https://gitcode.com/"+UpdateManager.GITCODE_REPOSITORY+"/releases/download/1.3.3/waimai-assistant-1.3.3.apk"),"allowedDownloadUrl allows GitCode release");
  check(UpdateManager.allowedDownloadUrl("https://file-cdn.gitcode.com/11523149/releases/id/waimai-assistant-1.3.3.apk?auth_key=abc"),"allowedDownloadUrl allows GitCode file-cdn");
  check(!UpdateManager.allowedDownloadUrl("https://github.com/other/repo/releases/latest/download/waimai-assistant-1.1.0.apk"),"allowedDownloadUrl rejects foreign repo");
  check(!UpdateManager.allowedDownloadUrl("https://gitcode.com/other/repo/releases/download/1.3.3/waimai-assistant-1.3.3.apk"),"allowedDownloadUrl rejects foreign GitCode repo");
  check(!UpdateManager.allowedDownloadUrl("https://api.gitcode.com/api/v5/repos/other/repo/releases/latest"),"allowedDownloadUrl rejects foreign GitCode API");
  check(!UpdateManager.allowedDownloadUrl("https://api.gitcode.com/api/v5/repos/"+UpdateManager.GITCODE_REPOSITORY+"/releases/latest?access_token=1"),"allowedDownloadUrl rejects query on GitCode API");
  check(!UpdateManager.allowedDownloadUrl("https://gitcode.com/login"),"allowedDownloadUrl rejects GitCode login redirect");
  check(!UpdateManager.allowedDownloadUrl("https://raw.gitcode.com/"+UpdateManager.GITCODE_REPOSITORY+"/raw/main/evil.apk"),"allowedDownloadUrl rejects raw.gitcode.com");
  check(!UpdateManager.allowedDownloadUrl("https://gitcode.com/"+UpdateManager.GITCODE_REPOSITORY+"/releases/download/../evil.apk"),"allowedDownloadUrl rejects path traversal");
  check(!UpdateManager.allowedDownloadUrl("https://github.com/"+UpdateManager.REPOSITORY+"/raw/main/evil.apk"),"allowedDownloadUrl rejects non-release github path");
  check(!UpdateManager.allowedDownloadUrl("http://github.com/"+UpdateManager.REPOSITORY+"/releases/latest/download/a.apk"),"allowedDownloadUrl rejects http");
  check(!UpdateManager.allowedDownloadUrl("https://github.com/"+UpdateManager.REPOSITORY+"/releases/latest/download/a.apk?x=1"),"allowedDownloadUrl rejects query on github.com");

  UpdateManager.UpdateInfo info=UpdateManager.buildUpdateInfo("1.1.0","waimai-assistant-1.1.0.apk","sha256:"+validSha,"1.1.0","三平台版");
  check(info!=null&&"1.1.0".equals(info.versionName)&&validSha.equals(info.sha256)&&info.downloadUrl.endsWith("/waimai-assistant-1.1.0.apk"),"buildUpdateInfo parses valid manifest");
  check(info.downloadUrls.length==2&&info.downloadUrls[0].startsWith("https://gitcode.com/")&&info.downloadUrls[1].startsWith("https://github.com/"),"buildUpdateInfo builds ordered dual-source fallback URLs");
  check(UpdateManager.buildUpdateInfo("1.1.0","other.apk",validSha,"","")==null,"buildUpdateInfo rejects mismatched apkName");
  check(UpdateManager.buildUpdateInfo("1.1.0","waimai-assistant-1.1.0.apk","bad","","")==null,"buildUpdateInfo rejects invalid sha256");

  java.util.List<Exception> timeouts=java.util.Arrays.asList(new java.net.SocketTimeoutException("m"),new java.net.SocketTimeoutException("g"));
  check(UpdateManager.describeCheckError(timeouts).contains("超时"),"describeCheckError reports dual timeout");
  java.util.List<Exception> ioErrors=java.util.Arrays.asList(new java.io.IOException("404"),new java.net.SocketTimeoutException("g"));
  check(UpdateManager.describeCheckError(ioErrors).contains("国内镜像与 GitHub 均不可达"),"describeCheckError reports dual unreachable");
 }
}
