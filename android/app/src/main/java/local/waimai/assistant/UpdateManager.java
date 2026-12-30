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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;

final class UpdateManager {
 static final String REPOSITORY="silentfire123/waimai-query-assistant";
 static final String GITCODE_REPOSITORY="silentfire123/waimai-query-assistant";
 static final String GITCODE_LATEST_API="https://api.gitcode.com/api/v5/repos/"+GITCODE_REPOSITORY+"/releases/latest";
 static final String GITHUB_MANIFEST="https://github.com/"+REPOSITORY+"/releases/latest/download/update.json";
 static final long AUTO_CHECK_INTERVAL_MS=12L*60L*60L*1000L;
 private static final String PREFS_NAME="waimai_update_prefs";
 private static final String PREF_LAST_AUTO_CHECK_OK_MS="last_auto_check_ok_ms";
 private static final String APK_PREFIX="waimai-assistant-";
 private static final int MAX_METADATA=2*1024*1024;
 private static final int MAX_APK=100*1024*1024;
 private static final int METADATA_CONNECT_TIMEOUT_MS=6000;
 private static final int METADATA_READ_TIMEOUT_MS=8000;
 private static final int DOWNLOAD_CONNECT_TIMEOUT_MS=10000;
 private static final int DOWNLOAD_READ_TIMEOUT_MS=20000;
 private static final AtomicBoolean downloading=new AtomicBoolean(false);

 interface Callback { void found(UpdateInfo info); void upToDate(String currentVersion); void failed(String message); }
 interface DownloadCallback { void completed(File apk); void failed(String message); default void progress(int percent,long downloadedBytes,long totalBytes){} }

 static final class UpdateInfo {
  final String versionName,title,notes,downloadUrl,sha256,apkName;
  final String[] downloadUrls;
  UpdateInfo(String versionName,String title,String notes,String downloadUrl,String sha256,String apkName){
   this(versionName,title,notes,new String[]{downloadUrl},sha256,apkName);
  }
  UpdateInfo(String versionName,String title,String notes,String[] downloadUrls,String sha256,String apkName){
   this.versionName=versionName;this.title=title;this.notes=notes;
   this.downloadUrls=(downloadUrls!=null&&downloadUrls.length>0)?downloadUrls.clone():new String[0];
   this.downloadUrl=this.downloadUrls.length>0?this.downloadUrls[0]:"";
   this.sha256=sha256;this.apkName=apkName;
  }
 }

 private UpdateManager(){}

 static String gitcodeReleaseAssetUrl(String version,String fileName){
  return "https://gitcode.com/"+GITCODE_REPOSITORY+"/releases/download/"+version+"/"+fileName;
 }

 static String[] manifestSources(){return new String[]{GITCODE_LATEST_API,GITHUB_MANIFEST};}

 static String[] buildDownloadUrls(String version,String apkName){
  return new String[]{
   gitcodeReleaseAssetUrl(version,apkName),
   "https://github.com/"+REPOSITORY+"/releases/latest/download/"+apkName
  };
 }

 static boolean shouldAutoCheck(long lastCheckedMs,long nowMs){
  if(lastCheckedMs<=0L||nowMs<=0L)return true;
  if(nowMs<lastCheckedMs)return true;
  return (nowMs-lastCheckedMs)>=AUTO_CHECK_INTERVAL_MS;
 }

 static boolean shouldAutoCheck(Context context){
  try{
   long last=context.getSharedPreferences(PREFS_NAME,Context.MODE_PRIVATE).getLong(PREF_LAST_AUTO_CHECK_OK_MS,0L);
   return shouldAutoCheck(last,System.currentTimeMillis());
  }catch(Exception e){return true;}
 }

 static void markAutoCheckCompleted(Context context){
  try{
   context.getSharedPreferences(PREFS_NAME,Context.MODE_PRIVATE).edit().putLong(PREF_LAST_AUTO_CHECK_OK_MS,System.currentTimeMillis()).apply();
  }catch(Exception ignored){}
 }

 static void check(Context context,Callback callback){
  new Thread(()->{
   List<Exception> errors=new ArrayList<>();
   try{
    PackageInfo current=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
    long currentCode=Build.VERSION.SDK_INT>=28?current.getLongVersionCode():current.versionCode;
    for(int i=0;i<2;i++){
     try{
      JSONObject manifest;
      if(i==0){
       JSONObject latest=getJson(GITCODE_LATEST_API,"application/json");
       if(latest.optBoolean("prerelease",false))throw new IOException("国内镜像最新版本为预发布版");
       String tag=normalizeVersion(latest.optString("tag_name","").trim());
       if(tag==null)throw new IOException("国内镜像发布标签格式异常");
       manifest=getJson(gitcodeReleaseAssetUrl(tag,"update.json"),"application/json");
      }else{
       manifest=getJson(GITHUB_MANIFEST,"application/json");
      }
      String version=normalizeVersion(manifest.optString("versionName","").trim());
      long remoteCode=manifest.optLong("versionCode",-1);
      if(version==null||remoteCode<1)throw new IOException("远端更新清单格式异常，暂无法检查更新");
      if(remoteCode<=currentCode||compareVersions(version,current.versionName)<=0){callback.upToDate(current.versionName);return;}
      UpdateInfo info=buildUpdateInfo(version,manifest);
      if(info==null)throw new IOException("远端更新清单缺少有效安装包或校验值");
      callback.found(info);
      return;
     }catch(Exception e){errors.add(e);}
    }
    callback.failed(describeCheckError(errors));
   }catch(Exception e){errors.add(e);callback.failed(describeCheckError(errors));}
  },"waimai-update-check").start();
 }

 static boolean isDownloading(){return downloading.get();}

 static void download(Context context,UpdateInfo info,DownloadCallback callback){
  if(!downloading.compareAndSet(false,true)){callback.failed("正在下载更新，请稍候");return;}
  new Thread(()->{
   File part=new File(context.getCacheDir(),"waimai-update.apk.part");
   File target=new File(context.getCacheDir(),"waimai-update.apk");
   String[] urls=(info.downloadUrls!=null&&info.downloadUrls.length>0)?info.downloadUrls:new String[]{info.downloadUrl};
   Exception lastError=null;
   Exception verifyError=null;
   try{
    for(String url:urls){
     if(url==null||url.trim().isEmpty())continue;
     try{
      if(part.exists()&&!part.delete())throw new IOException("无法清理临时更新文件");
      String digest=downloadFile(url,part,callback);
      if(!info.sha256.equalsIgnoreCase(digest))throw new IOException("APK 校验失败");
      verifyApkSignature(context,part);
      if(target.exists()&&!target.delete())throw new IOException("无法替换旧更新文件");
      if(!part.renameTo(target))throw new IOException("无法保存更新文件");
      callback.completed(target);
      return;
     }catch(Exception e){
      if(part.exists())part.delete();
      lastError=e;
      String m=e.getMessage();
      if(m!=null&&(m.contains("APK 校验失败")||m.contains("APK 签名与当前安装版本不一致")))verifyError=e;
     }
    }
    Exception report=verifyError!=null?verifyError:lastError;
    String msg=report==null?null:report.getMessage();
    if(report instanceof SocketTimeoutException)msg="下载更新超时（国内镜像与 GitHub 均未响应），请检查网络后重试";
    else if(msg==null||msg.trim().isEmpty())msg="更新下载失败（国内镜像与 GitHub 均不可达），请检查网络后重试";
    callback.failed(msg);
   }finally{
    if(part.exists())part.delete();
    downloading.set(false);
   }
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
  String cleanVersion=normalizeVersion(version);
  if(cleanVersion==null)return null;
  String apkName=(rawApkName==null?APK_PREFIX+cleanVersion+".apk":rawApkName).trim();
  if(!apkName.matches("waimai-assistant-[0-9]+\\.[0-9]+\\.[0-9]+\\.apk")||!apkName.equals(APK_PREFIX+cleanVersion+".apk"))return null;
  String sha=normalizeDigest(rawSha);
  if(sha==null)return null;
  String[] urls=buildDownloadUrls(cleanVersion,apkName);
  String title=(rawTitle==null?"":rawTitle).trim();
  if(title.isEmpty())title="版本 "+cleanVersion;
  String notes=(rawNotes==null?"":rawNotes).trim();
  if(notes.isEmpty())notes="本次发布未提供更新说明。";
  if(notes.length()>8000)notes=notes.substring(0,8000)+"\n…";
  return new UpdateInfo(cleanVersion,title,notes,urls,sha,apkName);
 }

 static String describeCheckError(List<Exception> errors){
  if(errors==null||errors.isEmpty())return "版本检查失败，请检查网络后重试";
  boolean allTimeout=true,allSecurity=true,allJson=true,allManifestFormat=true,hasIo=false;
  for(Exception e:errors){
   if(!(e instanceof SocketTimeoutException))allTimeout=false;
   if(!(e instanceof SecurityException))allSecurity=false;
   if(!(e instanceof org.json.JSONException))allJson=false;
   String m=e.getMessage();
   if(m==null||!m.startsWith("远端更新清单"))allManifestFormat=false;
   if(e instanceof IOException)hasIo=true;
  }
  if(allTimeout)return "检查更新超时（国内镜像与 GitHub 均未响应），请检查网络后重试";
  if(allSecurity)return "更新地址校验未通过";
  if(allJson)return "远端更新清单解析失败";
  if(allManifestFormat)return errors.get(errors.size()-1).getMessage();
  if(hasIo)return "检查更新失败（国内镜像与 GitHub 均不可达），请检查网络后重试";
  return "版本检查失败，请检查网络后重试";
 }

 private static JSONObject getJson(String url,String accept)throws Exception{return new JSONObject(getText(url,accept));}

 private static String getText(String url,String accept)throws Exception{
  HttpsURLConnection connection=open(url,"GET",accept,METADATA_CONNECT_TIMEOUT_MS,METADATA_READ_TIMEOUT_MS);
  try{return readText(connection,MAX_METADATA);}finally{connection.disconnect();}
 }

 private static HttpsURLConnection open(String url,String method,String accept,int connectTimeoutMs,int readTimeoutMs)throws Exception{
  String current=url;
  for(int attempt=0;attempt<4;attempt++){
   if(!allowedDownloadUrl(current))throw new SecurityException("不受支持的更新地址");
   HttpsURLConnection c=(HttpsURLConnection)new URL(current).openConnection();
   c.setInstanceFollowRedirects(false);c.setConnectTimeout(connectTimeoutMs);c.setReadTimeout(readTimeoutMs);c.setRequestMethod(method);c.setUseCaches(false);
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
  HttpsURLConnection c=open(url,"GET","application/octet-stream",DOWNLOAD_CONNECT_TIMEOUT_MS,DOWNLOAD_READ_TIMEOUT_MS);
  try{
   String contentType=c.getContentType();
   if(contentType!=null&&contentType.toLowerCase(Locale.ROOT).startsWith("text/html"))throw new IOException("更新源返回非安装包内容");
   MessageDigest digest=MessageDigest.getInstance("SHA-256");long total=0,lastReported=0,contentLength=c.getContentLengthLong();
   try(InputStream in=c.getInputStream();OutputStream out=new BufferedOutputStream(new FileOutputStream(target))){
    byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1){total+=n;if(total>MAX_APK)throw new IOException("APK 文件过大");digest.update(buffer,0,n);out.write(buffer,0,n);if(callback!=null&&total-lastReported>=65536){lastReported=total;int percent=contentLength>0?(int)Math.min(100,total*100/contentLength):-1;callback.progress(percent,total,contentLength);}}out.flush();
    if(callback!=null){int percent=contentLength>0?(int)Math.min(100,total*100/contentLength):-1;callback.progress(percent,total,contentLength);}
   }
   return hex(digest.digest());
  }finally{c.disconnect();}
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
  try{
   URL url=new URL(value);
   if(!"https".equalsIgnoreCase(url.getProtocol()))return false;
   if(url.getUserInfo()!=null)return false;
   if(url.getPort()!=-1&&url.getPort()!=443)return false;
   if(url.getRef()!=null)return false;
   String host=url.getHost(),path=url.getPath();
   if(host==null||path==null||path.contains(".."))return false;
   boolean github=host.equalsIgnoreCase("github.com")&&path.startsWith("/"+REPOSITORY+"/releases/")&&url.getQuery()==null;
   boolean githubCdn=host.equalsIgnoreCase("objects.githubusercontent.com")||host.equalsIgnoreCase("release-assets.githubusercontent.com")||host.equalsIgnoreCase("github-releases.githubusercontent.com");
   boolean gitcodeApi=host.equalsIgnoreCase("api.gitcode.com")&&path.equals("/api/v5/repos/"+GITCODE_REPOSITORY+"/releases/latest")&&url.getQuery()==null;
   boolean gitcodeRelease=host.equalsIgnoreCase("gitcode.com")&&path.startsWith("/"+GITCODE_REPOSITORY+"/releases/download/")&&url.getQuery()==null;
   boolean gitcodeCdn=host.equalsIgnoreCase("file-cdn.gitcode.com")&&path.startsWith("/");
   return github||githubCdn||gitcodeApi||gitcodeRelease||gitcodeCdn;
  }catch(Exception e){return false;}
 }

 private static String hex(byte[] bytes){StringBuilder out=new StringBuilder(bytes.length*2);for(byte b:bytes)out.append(String.format(Locale.ROOT,"%02x",b&255));return out.toString();}
}
