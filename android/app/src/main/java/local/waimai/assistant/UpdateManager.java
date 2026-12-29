package local.waimai.assistant;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;

final class UpdateManager {
 static final String REPOSITORY="silentfire123/waimai-query-assistant";
 private static final String MANIFEST="https://github.com/"+REPOSITORY+"/releases/latest/download/update.json";
 private static final String APK_PREFIX="waimai-assistant-";
 private static final int MAX_METADATA=2*1024*1024;
 private static final int MAX_APK=100*1024*1024;
 private static final AtomicBoolean downloading=new AtomicBoolean(false);

 interface Callback { void found(UpdateInfo info); void upToDate(String currentVersion); void failed(String message); }
 interface DownloadCallback { void completed(File apk); void failed(String message); default void progress(int percent,long downloadedBytes,long totalBytes){} }

 static final class UpdateInfo {
  final String versionName,title,notes,downloadUrl,sha256,apkName;
  UpdateInfo(String versionName,String title,String notes,String downloadUrl,String sha256,String apkName){
   this.versionName=versionName;this.title=title;this.notes=notes;this.downloadUrl=downloadUrl;this.sha256=sha256;this.apkName=apkName;
  }
 }

 private UpdateManager(){}

 static void check(Context context,Callback callback){
  new Thread(()->{
   try{
    JSONObject manifest=getJson(MANIFEST,"application/json");
    String version=normalizeVersion(manifest.optString("versionName","").trim());
    long remoteCode=manifest.optLong("versionCode",-1);
    if(version==null||remoteCode<1){callback.failed("远端更新清单格式异常，暂无法检查更新");return;}
    PackageInfo current=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
    long currentCode=Build.VERSION.SDK_INT>=28?current.getLongVersionCode():current.versionCode;
    if(remoteCode<=currentCode||compareVersions(version,current.versionName)<=0){callback.upToDate(current.versionName);return;}
    UpdateInfo info=buildUpdateInfo(version,manifest);
    if(info==null){callback.failed("远端更新清单缺少有效安装包或校验值");return;}
    callback.found(info);
   }catch(Exception e){callback.failed(describeCheckError(e));}
  },"waimai-update-check").start();
 }

 static boolean isDownloading(){return downloading.get();}

 static void download(Context context,UpdateInfo info,DownloadCallback callback){
  if(!downloading.compareAndSet(false,true)){callback.failed("正在下载更新，请稍候");return;}
  new Thread(()->{
   File part=new File(context.getCacheDir(),"waimai-update.apk.part");
   File target=new File(context.getCacheDir(),"waimai-update.apk");
   try{
    if(part.exists()&&!part.delete())throw new IOException("无法清理临时更新文件");
    String digest=downloadFile(info.downloadUrl,part,callback);
    if(!info.sha256.equalsIgnoreCase(digest))throw new IOException("APK 校验失败");
    verifyApkSignature(context,part);
    if(target.exists()&&!target.delete())throw new IOException("无法替换旧更新文件");
    if(!part.renameTo(target))throw new IOException("无法保存更新文件");
    callback.completed(target);
   }catch(Exception e){if(part.exists())part.delete();callback.failed(e.getMessage()==null?"更新下载失败":e.getMessage());}
   finally{downloading.set(false);}
  },"waimai-update-download").start();
 }

 @SuppressWarnings("deprecation")
 private static void verifyApkSignature(Context context,File apk)throws Exception{
  PackageManager pm=context.getPackageManager();
  int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
  PackageInfo installed=pm.getPackageInfo(context.getPackageName(),flags);
  PackageInfo downloaded=pm.getPackageArchiveInfo(apk.getAbsolutePath(),flags);
  Set<String> current=signingDigests(installed);
  Set<String> incoming=signingDigests(downloaded);
  if(current.isEmpty()||!current.equals(incoming))throw new IOException("APK 签名与当前安装版本不一致");
 }

 @SuppressWarnings("deprecation")
 private static Set<String> signingDigests(PackageInfo info)throws Exception{
  Set<String> out=new HashSet<>();
  if(info==null)return out;
  Signature[] sigs;
  if(Build.VERSION.SDK_INT>=28&&info.signingInfo!=null){
   sigs=info.signingInfo.hasMultipleSigners()?info.signingInfo.getApkContentsSigners():info.signingInfo.getSigningCertificateHistory();
  }else{
   sigs=info.signatures;
  }
  if(sigs==null)return out;
  MessageDigest md=MessageDigest.getInstance("SHA-256");
  for(Signature s:sigs){if(s!=null)out.add(hex(md.digest(s.toByteArray())));}
  return out;
 }

 static File cachedApk(Context context){
  File file=new File(context.getCacheDir(),"waimai-update.apk");
  return file.isFile()&&file.length()>0?file:null;
 }

 @SuppressWarnings("deprecation")
 static void cleanupStaleApk(Context context){
  try{
   if(downloading.get())return;
   File apk=cachedApk(context);
   if(apk==null)return;
   PackageManager pm=context.getPackageManager();
   PackageInfo current=pm.getPackageInfo(context.getPackageName(),0);
   long currentCode=Build.VERSION.SDK_INT>=28?current.getLongVersionCode():current.versionCode;
   PackageInfo archive=pm.getPackageArchiveInfo(apk.getAbsolutePath(),0);
   long archiveCode=archive==null?-1:(Build.VERSION.SDK_INT>=28?archive.getLongVersionCode():archive.versionCode);
   if((archive==null||archiveCode<=currentCode)&&!downloading.get())apk.delete();
  }catch(Exception ignored){}
 }

 static UpdateInfo buildUpdateInfo(String version,JSONObject manifest){
  return buildUpdateInfo(version,manifest.optString("apkName",APK_PREFIX+version+".apk"),manifest.optString("sha256",null),manifest.optString("title",""),manifest.optString("notes",""));
 }

 static UpdateInfo buildUpdateInfo(String version,String rawApkName,String rawSha,String rawTitle,String rawNotes){
  String apkName=(rawApkName==null?APK_PREFIX+version+".apk":rawApkName).trim();
  if(!apkName.matches("waimai-assistant-[0-9]+\\.[0-9]+\\.[0-9]+\\.apk")||!apkName.equals(APK_PREFIX+version+".apk"))return null;
  String sha=normalizeDigest(rawSha);
  if(sha==null)return null;
  String url="https://github.com/"+REPOSITORY+"/releases/latest/download/"+apkName;
  String title=(rawTitle==null?"":rawTitle).trim();
  if(title.isEmpty())title="版本 "+version;
  String notes=(rawNotes==null?"":rawNotes).trim();
  if(notes.isEmpty())notes="本次发布未提供更新说明。";
  if(notes.length()>8000)notes=notes.substring(0,8000)+"\n…";
  return new UpdateInfo(version,title,notes,url,sha,apkName);
 }

 private static String describeCheckError(Exception e){
  if(e instanceof SocketTimeoutException)return "连接 GitHub 超时，请检查网络或开启可访问 GitHub 的代理后重试";
  if(e instanceof SecurityException)return "更新地址校验未通过";
  if(e instanceof org.json.JSONException)return "远端更新清单解析失败";
  String msg=e.getMessage();
  if(msg!=null&&(msg.startsWith("更新服务返回 HTTP ")||msg.startsWith("更新地址")||msg.startsWith("更新信息")))return msg;
  if(e instanceof IOException)return "连接 GitHub 失败，请检查网络或开启可访问 GitHub 的代理后重试";
  return "版本检查失败，请检查网络后重试";
 }

 private static JSONObject getJson(String url,String accept)throws Exception{return new JSONObject(getText(url,accept));}

 private static String getText(String url,String accept)throws Exception{
  HttpsURLConnection connection=open(url,"GET",accept);
  try{return readText(connection,MAX_METADATA);}finally{connection.disconnect();}
 }

 private static HttpsURLConnection open(String url,String method,String accept)throws Exception{
  String current=url;
  for(int attempt=0;attempt<4;attempt++){
    if(!allowedDownloadUrl(current)&&!current.equals(MANIFEST))throw new SecurityException("不受支持的更新地址");
   HttpsURLConnection c=(HttpsURLConnection)new URL(current).openConnection();
   c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(20000);c.setRequestMethod(method);c.setUseCaches(false);
   c.setRequestProperty("Accept",accept);c.setRequestProperty("User-Agent","waimai-query-assistant-update");
   int status=c.getResponseCode();
   if(status>=300&&status<400){String location=c.getHeaderField("Location");c.disconnect();if(location==null)throw new IOException("更新地址重定向无效");current=new URL(new URL(current),location).toString();continue;}
   if(status<200||status>=300){c.disconnect();throw new IOException("更新服务返回 HTTP "+status);}
   return c;
  }
  throw new IOException("更新地址重定向过多");
 }

 private static String readText(HttpsURLConnection c,int max)throws Exception{
  InputStream source=c.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream();
  try(InputStream in=source){byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){if(data.size()+n>max)throw new IOException("更新信息过大");data.write(buffer,0,n);}}
  return new String(data.toByteArray(),StandardCharsets.UTF_8);
 }

 private static String downloadFile(String url,File target,DownloadCallback callback)throws Exception{
  HttpsURLConnection c=open(url,"GET","application/octet-stream");MessageDigest digest=MessageDigest.getInstance("SHA-256");long total=0,lastReported=0,contentLength=c.getContentLengthLong();
  try(InputStream in=c.getInputStream();OutputStream out=new BufferedOutputStream(new FileOutputStream(target))){
   byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){total+=n;if(total>MAX_APK)throw new IOException("APK 文件过大");digest.update(buffer,0,n);out.write(buffer,0,n);if(callback!=null&&total-lastReported>=65536){lastReported=total;int percent=contentLength>0?(int)Math.min(100,total*100/contentLength):-1;callback.progress(percent,total,contentLength);}}out.flush();
   if(callback!=null){int percent=contentLength>0?(int)Math.min(100,total*100/contentLength):-1;callback.progress(percent,total,contentLength);}
  }finally{c.disconnect();}
  return hex(digest.digest());
 }

 static String normalizeDigest(String value){
  if(value==null)return null;String text=value.trim().toLowerCase(Locale.ROOT);if(text.startsWith("sha256:"))text=text.substring(7);return text.matches("[0-9a-f]{64}")?text:null;
 }

 private static String normalizeVersion(String value){
  if(value==null)return null;String text=value.trim();if(text.startsWith("v")||text.startsWith("V"))text=text.substring(1);return text.matches("[0-9]+\\.[0-9]+\\.[0-9]+")?text:null;
 }

 static int compareVersions(String left,String right){
  String a=normalizeVersion(left),b=normalizeVersion(right);if(a==null||b==null)return 0;String[] x=a.split("\\."),y=b.split("\\.");for(int i=0;i<3;i++){int n=Integer.parseInt(x[i]),m=Integer.parseInt(y[i]);if(n!=m)return n<m?-1:1;}return 0;
 }

 static boolean allowedDownloadUrl(String value){
  try{URL url=new URL(value);String host=url.getHost(),path=url.getPath();boolean github=host.equalsIgnoreCase("github.com")&&path!=null&&path.startsWith("/"+REPOSITORY+"/releases/");boolean cdn=host.equalsIgnoreCase("objects.githubusercontent.com")||host.equalsIgnoreCase("release-assets.githubusercontent.com")||host.equalsIgnoreCase("github-releases.githubusercontent.com");return "https".equalsIgnoreCase(url.getProtocol())&&(github||cdn)&&url.getUserInfo()==null&&(url.getPort()==-1||url.getPort()==443)&&(cdn||url.getQuery()==null)&&url.getRef()==null;}catch(Exception e){return false;}
 }

 private static String hex(byte[] bytes){StringBuilder out=new StringBuilder(bytes.length*2);for(byte b:bytes)out.append(String.format(Locale.ROOT,"%02x",b&255));return out.toString();}
}
