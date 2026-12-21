package local.waimai.assistant;

public class NativeSelfTest {
 static void check(boolean value,String label){if(!value)throw new AssertionError(label);System.out.println("PASS "+label);}
 public static void main(String[] args) throws Exception {
  check(ProtocolCrypto.md5("abc").equals("900150983cd24fb0d6963f7d28e17f72"),"MD5 header signature");
  NetworkPolicy.check("https://gw.xiaocantech.com/rpc","POST","FusionService.GetFeedPromotions");NetworkPolicy.check("https://gw.xiaocantech.com/rpc","POST","FusionService.GetMeiTuanPromotions");NetworkPolicy.check("https://gw.xiaocantech.com/rpc","POST","SilkwormLbsService.Suggestion");
  check(true,"exact read-only upstream paths allowed");
  boolean mapBlocked=false;try{NetworkPolicy.check("https://restapi.amap.com/v3/geocode/regeo?key=test","GET","");}catch(SecurityException e){mapBlocked=true;}check(mapBlocked,"removed map-key upstream blocked");
  for(String url:new String[]{"http://gw.xiaocantech.com/rpc","https://gw.xiaocantech.com.evil.test/rpc","https://gw.xiaocantech.com@evil.test/rpc","https://gw.xiaocantech.com:444/rpc","https://gw.xiaocantech.com/rpc/../rpc","https://gw.xiaocantech.com/rpc?x=1","file:///data/data/private","https://127.0.0.1/rpc","https://gw.xiaocantech.com/rpc#fragment"}){boolean blocked=false;try{NetworkPolicy.check(url,"POST","FusionService.GetFeedPromotions");}catch(Exception e){blocked=true;}check(blocked,"blocked URL "+url);}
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

  check(UpdateManager.allowedDownloadUrl("https://github.com/"+UpdateManager.REPOSITORY+"/releases/latest/download/waimai-assistant-1.0.10.apk"),"allowedDownloadUrl allows repo release");
  check(UpdateManager.allowedDownloadUrl("https://release-assets.githubusercontent.com/github-production-release-asset/1?sig=ok"),"allowedDownloadUrl allows release-assets CDN");
  check(!UpdateManager.allowedDownloadUrl("https://github.com/other/repo/releases/latest/download/waimai-assistant-1.0.10.apk"),"allowedDownloadUrl rejects foreign repo");
  check(!UpdateManager.allowedDownloadUrl("https://github.com/"+UpdateManager.REPOSITORY+"/raw/main/evil.apk"),"allowedDownloadUrl rejects non-release github path");
  check(!UpdateManager.allowedDownloadUrl("http://github.com/"+UpdateManager.REPOSITORY+"/releases/latest/download/a.apk"),"allowedDownloadUrl rejects http");
  check(!UpdateManager.allowedDownloadUrl("https://github.com/"+UpdateManager.REPOSITORY+"/releases/latest/download/a.apk?x=1"),"allowedDownloadUrl rejects query on github.com");

  UpdateManager.UpdateInfo info=UpdateManager.buildUpdateInfo("1.0.10","waimai-assistant-1.0.10.apk","sha256:"+validSha,"1.0.10","稳定版");
  check(info!=null&&"1.0.10".equals(info.versionName)&&validSha.equals(info.sha256)&&info.downloadUrl.endsWith("/waimai-assistant-1.0.10.apk"),"buildUpdateInfo parses valid manifest");
  check(UpdateManager.buildUpdateInfo("1.0.10","other.apk",validSha,"","")==null,"buildUpdateInfo rejects mismatched apkName");
  check(UpdateManager.buildUpdateInfo("1.0.10","waimai-assistant-1.0.10.apk","bad","","")==null,"buildUpdateInfo rejects invalid sha256");
 }
}
