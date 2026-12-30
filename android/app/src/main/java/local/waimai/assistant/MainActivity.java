package local.waimai.assistant;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.location.*;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import android.provider.Settings;

public class MainActivity extends Activity {
 private static final String ORIGIN="https://appassets.androidplatform.net";
 private FrameLayout rootContainer;private WebView web;private PhoneStore store;private final Handler main=new Handler(Looper.getMainLooper());
 private final ExecutorService httpWorker=Executors.newFixedThreadPool(3);
 private final ExecutorService ioWorker=Executors.newSingleThreadExecutor();
 private boolean resolvingLocation,darkMode=false;private volatile boolean queryActive=false;private long lastBackPressMs=0;private Location bestLocation;private Runnable locationFallbackTask,locationTimeoutTask;private String locationRequest,exportRequest,exportText;private LocationListener locationListener;private final Map<String,Boolean> inFlight=new ConcurrentHashMap<>();private boolean updateCheckStarted,pendingInstall;private AlertDialog updateDialog;
 @Override public void onCreate(Bundle state){super.onCreate(state);store=new PhoneStore(this);
  if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::handleBack);
  if(WebView.getCurrentWebViewPackage()==null){showFatal("未检测到 Android System WebView，请先在系统中安装或启用它。");return;}
  try{int major=Integer.parseInt(WebView.getCurrentWebViewPackage().versionName.split("\\.")[0]);if(major<105){showFatal("请先更新 Android System WebView 或 Chrome 至 105 或更新版本，再打开应用。");return;}}catch(Exception ignored){}
  rootContainer=new FrameLayout(this);
  rootContainer.setBackgroundColor(Color.rgb(255,255,255));
  web=new WebView(this);web.setBackgroundColor(Color.rgb(246,248,251));
  rootContainer.addView(web,new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT));
  setContentView(rootContainer);
  rootContainer.setOnApplyWindowInsetsListener((v,insets)->{if(Build.VERSION.SDK_INT>=30){android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());v.setPadding(bars.left,bars.top,bars.right,bars.bottom);return WindowInsets.CONSUMED;}else{v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets.consumeSystemWindowInsets();}});
  rootContainer.requestApplyInsets();
  applySystemBarTheme(false);
  WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setTextZoom(Math.round(100*getResources().getConfiguration().fontScale));s.setDomStorageEnabled(false);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setJavaScriptCanOpenWindowsAutomatically(false);s.setSupportMultipleWindows(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setGeolocationEnabled(false);s.setSaveFormData(false);s.setCacheMode(WebSettings.LOAD_NO_CACHE);
  CookieManager.getInstance().setAcceptCookie(false);CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);web.addJavascriptInterface(new Bridge(),"AndroidNative");
  web.setWebViewClient(new WebViewClient(){
   @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){return !trusted(request.getUrl())||!request.getUrl().getPath().equals("/");}
   @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){return asset(request.getUrl(),request.getMethod());}
   @Override public void onReceivedSslError(WebView v,android.webkit.SslErrorHandler h,android.net.http.SslError e){h.cancel();}
   @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){if(r.isForMainFrame())runOnUiThread(()->showFatal("内置页面加载失败，请重新打开应用或更新 Android System WebView。"));}
  });web.setWebChromeClient(new WebChromeClient(){@Override public void onPermissionRequest(PermissionRequest request){request.deny();}});
   web.loadUrl(ORIGIN+"/");checkForUpdate();
 }
  private AlertDialog.Builder themedDialog(){return new AlertDialog.Builder(this,darkMode?android.R.style.Theme_DeviceDefault_Dialog_Alert:android.R.style.Theme_DeviceDefault_Light_Dialog_Alert);}
  private static String formatMb(long bytes){return String.format(Locale.ROOT,"%.1f",bytes/(1024.0*1024.0));}
  private void checkForUpdate(){if(updateCheckStarted)return;updateCheckStarted=true;ioWorker.execute(()->UpdateManager.cleanupStaleApk(this));if(!UpdateManager.shouldAutoCheck(this))return;UpdateManager.check(this,new UpdateManager.Callback(){@Override public void found(UpdateManager.UpdateInfo info){UpdateManager.markAutoCheckCompleted(MainActivity.this);main.post(()->showUpdateDialog(info));}@Override public void upToDate(String currentVersion){UpdateManager.markAutoCheckCompleted(MainActivity.this);}@Override public void failed(String message){}});}
  private void showUpdateDialog(UpdateManager.UpdateInfo info){if(isFinishing()||isDestroyed())return;AlertDialog.Builder builder=themedDialog();Context ctx=builder.getContext();TextView text=new TextView(ctx);text.setText("当前版本："+currentVersion()+"\n最新版本："+info.versionName+"\n\n"+info.notes);text.setTextSize(16);text.setTextColor(darkMode?Color.rgb(226,232,240):Color.rgb(35,45,40));text.setPadding(36,12,36,12);ScrollView scroll=new ScrollView(ctx);scroll.addView(text);builder.setTitle("发现新版本 "+info.versionName).setView(scroll).setNegativeButton("暂不更新",null).setPositiveButton("立即更新",(dialog,which)->downloadUpdate(info)).show();}
  private String currentVersion(){try{return getPackageManager().getPackageInfo(getPackageName(),0).versionName;}catch(Exception e){return "未知";}}
  private void dismissUpdateProgress(){if(updateDialog!=null){try{if(updateDialog.isShowing())updateDialog.dismiss();}catch(Exception ignored){}updateDialog=null;}}
  private void downloadUpdate(UpdateManager.UpdateInfo info){
   if(UpdateManager.isDownloading()){Toast.makeText(this,"正在下载更新，请稍候",Toast.LENGTH_SHORT).show();return;}
   dismissUpdateProgress();
   AlertDialog.Builder builder=themedDialog();Context ctx=builder.getContext();
   LinearLayout box=new LinearLayout(ctx);box.setOrientation(LinearLayout.HORIZONTAL);box.setGravity(Gravity.CENTER_VERTICAL);int pad=(int)(24*getResources().getDisplayMetrics().density);box.setPadding(pad,pad,pad,pad);
   ProgressBar bar=new ProgressBar(ctx);box.addView(bar);
   TextView msg=new TextView(ctx);msg.setText("正在下载并校验 APK…");msg.setPadding((int)(16*getResources().getDisplayMetrics().density),0,0,0);box.addView(msg);
   updateDialog=builder.setTitle("正在准备更新").setView(box).setCancelable(false).show();
   UpdateManager.download(this,info,new UpdateManager.DownloadCallback(){
    @Override public void progress(int percent,long downloaded,long total){main.post(()->{if(isFinishing()||isDestroyed()||updateDialog==null)return;if(percent>=100)msg.setText("正在校验 APK 签名与哈希…");else if(percent>=0&&total>0)msg.setText("正在下载 APK…"+percent+"% ("+formatMb(downloaded)+" / "+formatMb(total)+" MB)");else msg.setText("正在下载 APK…("+formatMb(downloaded)+" MB)");});}
    @Override public void completed(File apk){main.post(()->{if(isFinishing()||isDestroyed()){dismissUpdateProgress();return;}dismissUpdateProgress();installOrRequestPermission(apk);});}
    @Override public void failed(String message){main.post(()->{if(isFinishing()||isDestroyed()){dismissUpdateProgress();return;}dismissUpdateProgress();themedDialog().setTitle("更新失败").setMessage(message).setPositiveButton("知道了",null).show();});}
   });
  }
  private void installOrRequestPermission(File apk){if(Build.VERSION.SDK_INT>=26&&!getPackageManager().canRequestPackageInstalls()){pendingInstall=true;themedDialog().setTitle("需要安装权限").setMessage("请允许本应用安装已校验的新版本 APK。返回应用后会继续安装。").setNegativeButton("取消",(d,w)->pendingInstall=false).setPositiveButton("去设置",(d,w)->{try{startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getPackageName())));}catch(Exception e){startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS));}}).show();return;}startInstall(apk);}
  private void startInstall(File apk){if(apk==null||!apk.isFile()){themedDialog().setTitle("更新文件不存在").setMessage("请重新启动应用检查更新。").setPositiveButton("知道了",null).show();return;}pendingInstall=false;Uri uri=Uri.parse("content://"+UpdateProvider.AUTHORITY+"/apk");Intent intent=new Intent(Intent.ACTION_VIEW);intent.setDataAndType(uri,"application/vnd.android.package-archive");intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_ACTIVITY_NEW_TASK);try{startActivity(intent);}catch(Exception e){themedDialog().setTitle("无法打开安装器").setMessage("请在文件管理器中打开更新，或稍后重试。").setPositiveButton("知道了",null).show();}}
  @Override protected void onResume(){super.onResume();if(pendingInstall&&(Build.VERSION.SDK_INT<26||getPackageManager().canRequestPackageInstalls()))startInstall(UpdateManager.cachedApk(this));}
 private boolean trusted(Uri u){return "https".equals(u.getScheme())&&"appassets.androidplatform.net".equals(u.getHost())&&u.getUserInfo()==null&&(u.getPort()==-1||u.getPort()==443);}
 private WebResourceResponse asset(Uri uri,String method){try{
  String name=uri.getPath();if(!trusted(uri)||!"GET".equals(method)||uri.getQuery()!=null||name==null||!name.matches("/[a-zA-Z0-9._-]*")||name.contains(".."))return denied();
  if(name.equals("/"))name="/index.html";String file=name.substring(1),mime=file.endsWith(".html")?"text/html":file.endsWith(".css")?"text/css":file.endsWith(".json")?"application/json":"text/javascript";
  InputStream data=getAssets().open("www/"+file);Map<String,String> headers=new HashMap<>();headers.put("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");headers.put("X-Content-Type-Options","nosniff");headers.put("Cache-Control","no-store");return new WebResourceResponse(mime,"utf-8",200,"OK",headers,data);
 }catch(Exception e){return denied();}}
 private WebResourceResponse denied(){return new WebResourceResponse("text/plain","utf-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
 private void applySystemBarTheme(boolean dark){
  this.darkMode=dark;
  if(rootContainer!=null)rootContainer.setBackgroundColor(dark?Color.rgb(13,18,29):Color.rgb(255,255,255));
  if(web!=null)web.setBackgroundColor(dark?Color.rgb(10,14,22):Color.rgb(246,248,251));
  try{
   Window w=getWindow();
   if(w==null)return;
   if(Build.VERSION.SDK_INT>=30){
    WindowInsetsController c=w.getInsetsController();
    if(c!=null){
     int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
     c.setSystemBarsAppearance(dark?0:mask,mask);
    }
   }else{
    View decor=w.getDecorView();
    int flags=decor.getSystemUiVisibility();
    int lightFlags=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
    decor.setSystemUiVisibility(dark?(flags&~lightFlags):(flags|lightFlags));
   }
  }catch(Exception ignored){}
 }
 private void showFatal(String message){TextView text=new TextView(this);text.setText(message);text.setTextSize(18);text.setPadding(32,64,32,32);setContentView(text);}
 private void reply(String id,Object value,String error){inFlight.remove(id);main.post(()->{if(web==null||isFinishing())return;try{JSONObject result=new JSONObject().put("ok",error==null);if(error==null)result.put("value",value==null?JSONObject.NULL:value);else result.put("error",error);String js="window.__nativeResult&&window.__nativeResult("+JSONObject.quote(id)+","+result.toString()+");";web.evaluateJavascript(js.replace("\u2028","\\u2028").replace("\u2029","\\u2029"),null);}catch(Exception ignored){}});}
 public final class Bridge {
  private String cryptoJson(java.util.concurrent.Callable<String> fn){try{return new JSONObject().put("ok",true).put("value",fn.call()).toString();}catch(Exception e){try{return new JSONObject().put("ok",false).put("error","加解密失败").toString();}catch(Exception ignored){return "{\"ok\":false}";}}}
  @JavascriptInterface public String md5(String value){try{if(value.length()>8192)return "";return ProtocolCrypto.md5(value);}catch(Exception e){return "";}}
  @JavascriptInterface public String sha256(String value){try{if(value==null||value.length()>8192)return "";return ProtocolCrypto.sha256Hex(value);}catch(Exception e){return "";}}
  @JavascriptInterface public String aesCbcDecrypt(String cipher,String key,String iv){if(cipher==null||cipher.length()>4*1024*1024||key==null||iv==null)return "{\"ok\":false,\"error\":\"参数无效\"}";return cryptoJson(()->ProtocolCrypto.aesCbcDecrypt(cipher,key,iv));}
  @JavascriptInterface public String aesEcbEncrypt(String plain,String key){if(plain==null||plain.length()>262144||key==null)return "{\"ok\":false,\"error\":\"参数无效\"}";return cryptoJson(()->ProtocolCrypto.aesEcbEncrypt(plain,key));}
  @JavascriptInterface public String aesEcbDecrypt(String cipher,String key){if(cipher==null||cipher.length()>4*1024*1024||key==null)return "{\"ok\":false,\"error\":\"参数无效\"}";return cryptoJson(()->ProtocolCrypto.aesEcbDecrypt(cipher,key));}
  @JavascriptInterface public String rsaEncrypt(String plain,String pem){if(plain==null||plain.length()>2048||pem==null||pem.length()>4096)return "{\"ok\":false,\"error\":\"参数无效\"}";return cryptoJson(()->ProtocolCrypto.rsaEncrypt(plain,pem));}
  @JavascriptInterface public String rsaDecrypt(String cipher,String pem){if(cipher==null||cipher.length()>4096||pem==null||pem.length()>4096)return "{\"ok\":false,\"error\":\"参数无效\"}";return cryptoJson(()->ProtocolCrypto.rsaDecrypt(cipher,pem));}
  @JavascriptInterface public String uuid(){return UUID.randomUUID().toString();}
  @JavascriptInterface public String config(){try{return store.publicConfig().toString();}catch(Exception e){return "{}";}}
  @JavascriptInterface public String readState(){try{return store.readState();}catch(Exception e){return "{\"version\":-1}";}}
  @JavascriptInterface public String writeState(String text){try{store.writeState(text);return "";}catch(Exception e){return "无法保存手机数据，请检查剩余空间";}}
  @JavascriptInterface public boolean isVpnActive(){try{ConnectivityManager cm=(ConnectivityManager)getSystemService(CONNECTIVITY_SERVICE);if(cm==null)return false;Network active=cm.getActiveNetwork();NetworkCapabilities caps=active==null?null:cm.getNetworkCapabilities(active);return caps!=null&&caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN);}catch(Exception e){return false;}}
  @JavascriptInterface public void setTheme(String theme){boolean dark="dark".equals(theme);main.post(()->applySystemBarTheme(dark));}
  @JavascriptInterface public void cancelHttp(String id){if(id==null||!id.matches("[0-9]{1,12}"))return;inFlight.remove(id);ioWorker.execute(()->Upstream.cancel(id));}
  @JavascriptInterface public void setKeepScreenOn(boolean on){queryActive=on;main.post(()->{Window w=getWindow();if(w==null)return;if(on)w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);});}
  @JavascriptInterface public void call(String id,String operation,String json){
   if(id==null||!id.matches("[0-9]{1,12}")||inFlight.containsKey(id)){return;}
   if(json==null||json.length()>262144){reply(id,null,"手机操作数据过大，请稍后重试");return;}
   if(inFlight.size()>=8){reply(id,null,"当前手机操作较多，请稍后重试");return;}
   if(inFlight.putIfAbsent(id,true)!=null){return;}
   main.post(()->{if(web==null||!Objects.equals(web.getUrl(),ORIGIN+"/")){reply(id,null,"页面来源不受信任");return;}
    try{JSONObject input=new JSONObject(json);
     if(operation.equals("settings")){settings(id);return;}
     if(operation.equals("locate")){locate(id);return;}
     if(operation.equals("export")){export(id,input.getJSONObject("data"));return;}
     if(operation.equals("copy")){copyText(id,input.optString("text",""));return;}
     if(operation.equals("openMeituan")){openMeituan(id,input.optString("name",""),input.optString("meituanPoiId",""));return;}
     if(operation.equals("openXiaochan")){openXiaochan(id,input.optString("name",""));return;}
     if(operation.equals("openWechat")){openWechat(id,input.optString("name",""));return;}
     if(!operation.equals("http")){reply(id,null,"未支持的手机操作");return;}
     httpWorker.execute(()->{try{
      JSONObject secrets=store.secrets();
      Object value=Upstream.browserRequest(id,input,secrets);
      reply(id,value,null);
     }catch(Exception error){reply(id,null,"手机联网或鉴权失败，请检查网络及渠道凭证设置；不会自动重试");}});
    }catch(Exception error){reply(id,null,"手机操作参数无效");}
   });
  }
 }
 private EditText field(Context ctx,LinearLayout layout,String label,String value,boolean password){TextView title=new TextView(ctx);title.setText(label);layout.addView(title);EditText edit=new EditText(ctx);edit.setSingleLine(true);edit.setText(value);edit.setInputType(password?android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD:android.text.InputType.TYPE_CLASS_TEXT);edit.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);layout.addView(edit);return edit;}
 private void settings(String id){
  final JSONObject saved;try{saved=store.secrets();}catch(Exception error){themedDialog().setTitle("凭证无法解密").setMessage("手机密钥不可用。可清除应用数据后重新配置；这会删除已保存位置、名单和凭证。").setPositiveButton("知道了",(d,w)->reply(id,null,"凭证未修改")).setOnCancelListener(d->reply(id,null,"已取消")).show();return;}
  AlertDialog.Builder builder=themedDialog();Context ctx=builder.getContext();
  ScrollView scroll=new ScrollView(ctx);LinearLayout layout=new LinearLayout(ctx);layout.setOrientation(LinearLayout.VERTICAL);int pad=(int)(20*getResources().getDisplayMetrics().density);layout.setPadding(pad,pad,pad,pad);scroll.addView(layout);
  TextView note=new TextView(ctx);note.setText("小蚕可留空匿名查询；晓晓需填抓包 xx-token；歪麦内置 45 分钟防封冷却，需填抓包 token。所有凭证使用手机密钥加密保存，不回显明文、不随诊断导出。留空保留原值。\n查询请保持应用在前台，退出或被系统回收可能中断。");layout.addView(note);
  boolean hasXx=!saved.optString("XX_TOKEN","").trim().isEmpty(),hasWm=!saved.optString("WM_TOKEN","").trim().isEmpty();
  EditText xxToken=field(ctx,layout,hasXx?"晓晓 xx-token（已保存，留空保留原值）":"晓晓 xx-token（抓包获取，必填才查晓晓）","",true);
  EditText wmToken=field(ctx,layout,hasWm?"歪麦 token（已保存，留空保留原值）":"歪麦 token（抓包获取，45分钟防封冷却）","",true);
  CheckBox clearXx=new CheckBox(ctx);clearXx.setText("清空已保存的晓晓 xx-token");layout.addView(clearXx);
  CheckBox clearWm=new CheckBox(ctx);clearWm.setText("清空已保存的歪麦 token");layout.addView(clearWm);
  EditText silk=field(ctx,layout,"小蚕 Silk ID（可选，成对填写）",saved.optString("XC_SILK_ID",""),false),user=field(ctx,layout,"小蚕 User ID（可选）",saved.optString("XC_USER_ID",""),false);
  CheckBox clear=new CheckBox(ctx);clear.setText("删除全部已保存凭证，恢复仅小蚕匿名模式");layout.addView(clear);
  int gap=(int)(16*getResources().getDisplayMetrics().density);
  View divider=new View(ctx);LinearLayout.LayoutParams dividerParams=new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,(int)Math.max(1,getResources().getDisplayMetrics().density));dividerParams.topMargin=gap;dividerParams.bottomMargin=gap;divider.setLayoutParams(dividerParams);divider.setBackgroundColor(darkMode?Color.rgb(51,65,85):Color.rgb(220,227,221));layout.addView(divider);
  TextView versionText=new TextView(ctx);versionText.setText("当前版本："+currentVersion());versionText.setTextColor(darkMode?Color.rgb(226,232,240):Color.rgb(31,48,44));layout.addView(versionText);
  Button checkUpdate=new Button(ctx);checkUpdate.setText("检查更新");LinearLayout.LayoutParams btnParams=new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT,LinearLayout.LayoutParams.WRAP_CONTENT);btnParams.topMargin=(int)(8*getResources().getDisplayMetrics().density);checkUpdate.setLayoutParams(btnParams);layout.addView(checkUpdate);
  TextView updateStatus=new TextView(ctx);updateStatus.setVisibility(View.GONE);updateStatus.setPadding(0,(int)(8*getResources().getDisplayMetrics().density),0,0);layout.addView(updateStatus);
  final boolean[] replied={false};
  final java.util.function.BiConsumer<Object,String> finishReply=(val,err)->{if(replied[0])return;replied[0]=true;reply(id,val,err);};
  AlertDialog dialog=builder.setTitle("手机设置").setView(scroll).setPositiveButton("保存",null).setNegativeButton("取消",(d,w)->finishReply.accept(null,"已取消，凭证未修改")).setOnCancelListener(d->finishReply.accept(null,"已取消，凭证未修改")).create();
  checkUpdate.setOnClickListener(v->{
   checkUpdate.setEnabled(false);checkUpdate.setText("正在检查更新…");updateStatus.setVisibility(View.VISIBLE);updateStatus.setTextColor(darkMode?Color.rgb(148,163,184):Color.rgb(98,113,107));updateStatus.setText("正在检查更新（优先国内镜像）…");
   UpdateManager.check(MainActivity.this,new UpdateManager.Callback(){
    @Override public void found(UpdateManager.UpdateInfo info){UpdateManager.markAutoCheckCompleted(MainActivity.this);main.post(()->{if(isFinishing()||isDestroyed())return;checkUpdate.setEnabled(true);checkUpdate.setText("检查更新");if(dialog.isShowing())dialog.dismiss();finishReply.accept(true,null);showUpdateDialog(info);});}
    @Override public void upToDate(String ver){UpdateManager.markAutoCheckCompleted(MainActivity.this);main.post(()->{if(isFinishing()||isDestroyed())return;checkUpdate.setEnabled(true);checkUpdate.setText("检查更新");updateStatus.setTextColor(darkMode?Color.rgb(74,222,128):Color.rgb(35,100,71));updateStatus.setText("当前已是最新版本（"+(ver==null||ver.isEmpty()?currentVersion():ver)+"）");});}
    @Override public void failed(String message){main.post(()->{if(isFinishing()||isDestroyed())return;checkUpdate.setEnabled(true);checkUpdate.setText("检查更新");updateStatus.setTextColor(darkMode?Color.rgb(248,113,113):Color.rgb(158,52,45));updateStatus.setText(message);});}
   });
  });
  dialog.setOnShowListener(d->dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{try{
   JSONObject next=clear.isChecked()?new JSONObject():new JSONObject(saved.toString());if(!clear.isChecked()){
    String a=silk.getText().toString().trim(),b=user.getText().toString().trim();if(a.isEmpty())a="0";if(b.isEmpty())b="0";
    if(!a.matches("0|[1-9][0-9]{0,11}")||!b.matches("0|[1-9][0-9]{0,11}")||a.equals("0")!=b.equals("0"))throw new IllegalArgumentException("小蚕 ID 须为成对的最多 12 位数字；留空即匿名");
    next.put("XC_SILK_ID",a).put("XC_USER_ID",b);
    String xx=xxToken.getText().toString().trim(),wm=wmToken.getText().toString().trim();
    if(clearXx.isChecked())next.remove("XX_TOKEN");else if(!xx.isEmpty()){if(xx.length()>4096||xx.contains("\r")||xx.contains("\n"))throw new IllegalArgumentException("晓晓 xx-token 格式无效");next.put("XX_TOKEN",xx);}
    if(clearWm.isChecked())next.remove("WM_TOKEN");else if(!wm.isEmpty()){if(wm.length()>4096||wm.contains("\r")||wm.contains("\n"))throw new IllegalArgumentException("歪麦 token 格式无效");next.put("WM_TOKEN",wm);}
   }store.saveSecrets(next);dialog.dismiss();Toast.makeText(this,"已保存到手机，下次查询生效",Toast.LENGTH_LONG).show();finishReply.accept(true,null);
  }catch(IllegalArgumentException error){Toast.makeText(this,error.getMessage(),Toast.LENGTH_LONG).show();}catch(Exception error){Toast.makeText(this,"保存失败，请检查手机剩余空间",Toast.LENGTH_LONG).show();}}));dialog.show();
 }
 private void locate(String id){if(locationRequest!=null){reply(id,null,"定位已经在进行中");return;}locationRequest=id;
  if(checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)!=PackageManager.PERMISSION_GRANTED&&checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},11);return;}startLocation();}
 @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){super.onRequestPermissionsResult(request,permissions,results);if(request==11){if(checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED||checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED)startLocation();else finishLocation(null,"定位未授权，请搜索地址选点");}}
 private void startLocation(){
  final String requestedId=locationRequest;LocationManager manager=(LocationManager)getSystemService(LOCATION_SERVICE);
  try{
   resolvingLocation=false;bestLocation=null;
   if(locationFallbackTask!=null){main.removeCallbacks(locationFallbackTask);locationFallbackTask=null;}
   if(locationTimeoutTask!=null){main.removeCallbacks(locationTimeoutTask);locationTimeoutTask=null;}
   locationListener=new LocationListener(){
    @Override public void onLocationChanged(Location location){
     if(!Objects.equals(locationRequest,requestedId)||resolvingLocation)return;
     if(SystemClock.elapsedRealtimeNanos()-location.getElapsedRealtimeNanos()>TimeUnit.SECONDS.toNanos(30))return;
     if(!location.hasAccuracy())return;
     float acc=location.getAccuracy();
     if(acc<=100f){
      resolvingLocation=true;
      if(locationFallbackTask!=null){main.removeCallbacks(locationFallbackTask);locationFallbackTask=null;}
      stopLocationUpdates();resolveAddress(requestedId,location);
      return;
     }
     if(acc<=500f&&(bestLocation==null||acc<bestLocation.getAccuracy())){bestLocation=location;}
    }
    @Override public void onProviderDisabled(String p){}
    @Override public void onProviderEnabled(String p){}
    @Override public void onStatusChanged(String p,int status,Bundle b){}
   };
   List<String> providers=new ArrayList<>();
   if(Build.VERSION.SDK_INT>=31)providers.add(LocationManager.FUSED_PROVIDER);
   providers.add(LocationManager.NETWORK_PROVIDER);
   providers.add(LocationManager.GPS_PROVIDER);
   boolean requested=false;
   for(String provider:providers){
    if(provider.equals(LocationManager.GPS_PROVIDER)&&checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)!=PackageManager.PERMISSION_GRANTED)continue;
    try{if(manager.isProviderEnabled(provider)){manager.requestLocationUpdates(provider,0,0,locationListener,Looper.getMainLooper());requested=true;}}catch(Exception ignored){}
   }
   if(!requested){finishLocation(null,"请开启系统位置服务，或搜索地址选点");return;}
   locationFallbackTask=()->{if(Objects.equals(locationRequest,requestedId)&&!resolvingLocation&&bestLocation!=null){Location chosen=bestLocation;resolvingLocation=true;stopLocationUpdates();resolveAddress(requestedId,chosen);}};
   main.postDelayed(locationFallbackTask,8000);
   locationTimeoutTask=()->{if(Objects.equals(locationRequest,requestedId))finishLocation(null,"定位或地址识别超时，请检查精确定位权限，或搜索附近地址");};
   main.postDelayed(locationTimeoutTask,30000);
  }catch(Exception e){finishLocation(null,"定位不可用，请搜索地址选点");}
 }
 private void resolveAddress(String requestId,Location location){
  if(!Geocoder.isPresent()){completeAddress(requestId,null,"手机系统没有可用的地址识别服务，请搜索附近地址");return;}
  Geocoder geocoder=new Geocoder(this,Locale.SIMPLIFIED_CHINESE);
  if(Build.VERSION.SDK_INT>=33){
   try{geocoder.getFromLocation(location.getLatitude(),location.getLongitude(),1,new Geocoder.GeocodeListener(){
    @Override public void onGeocode(List<Address> results){addressResult(requestId,location,results);}
    @Override public void onError(String error){completeAddress(requestId,null,"当前位置地址识别失败，请搜索附近地址");}
   });}catch(Exception e){completeAddress(requestId,null,"当前位置地址识别失败，请搜索附近地址");}
  }else{
   ioWorker.execute(()->{try{addressResult(requestId,location,geocoder.getFromLocation(location.getLatitude(),location.getLongitude(),1));}catch(Exception e){completeAddress(requestId,null,"当前位置地址识别失败，请搜索附近地址");}});
  }
 }
 private void addressResult(String requestId,Location location,List<Address> results){
  try{
   if(results==null||results.isEmpty())throw new IOException();
   Address address=results.get(0);String line=address.getMaxAddressLineIndex()>=0?address.getAddressLine(0):null;
   String city=address.getLocality();if(city==null||city.trim().isEmpty())city=address.getSubAdminArea();
   if(city==null||city.trim().isEmpty())city=address.getAdminArea();
   String text=line==null?"":line.trim();
   if(text.isEmpty()){
    LinkedHashSet<String> parts=new LinkedHashSet<>();
    for(String part:new String[]{address.getAdminArea(),city,address.getSubLocality(),address.getThoroughfare(),address.getFeatureName()})if(part!=null&&!part.trim().isEmpty())parts.add(part.trim());
    text=String.join(" ",parts);
   }else if(city!=null&&!text.contains(city))text=city+" "+text;
   if(text.length()<2)throw new IOException();
   if(text.length()>80)text=text.substring(0,80);
   completeAddress(requestId,new JSONObject().put("lat",location.getLatitude()).put("lng",location.getLongitude()).put("address",text).put("city",city==null?"":city),null);
  }catch(Exception e){completeAddress(requestId,null,"手机系统未能识别当前位置地址，请搜索附近地址");}
 }
 private void completeAddress(String requestId,JSONObject value,String error){main.post(()->{if(Objects.equals(locationRequest,requestId))finishLocation(value,error);});}
 private void stopLocationUpdates(){if(locationListener!=null){try{((LocationManager)getSystemService(LOCATION_SERVICE)).removeUpdates(locationListener);}catch(Exception ignored){}locationListener=null;}}
 private void finishLocation(JSONObject value,String error){String id=locationRequest;locationRequest=null;resolvingLocation=false;bestLocation=null;if(locationFallbackTask!=null){main.removeCallbacks(locationFallbackTask);locationFallbackTask=null;}if(locationTimeoutTask!=null){main.removeCallbacks(locationTimeoutTask);locationTimeoutTask=null;}stopLocationUpdates();if(id!=null)reply(id,value,error);}
 private void copyText(String id,String text){if(text==null||text.trim().isEmpty()||text.length()>200){reply(id,null,"店名内容无效，无法复制");return;}try{ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);if(cm==null){reply(id,null,"系统剪贴板不可用");return;}cm.setPrimaryClip(ClipData.newPlainText("store-name",text));reply(id,true,null);}catch(Exception e){reply(id,null,"复制失败，请手动复制");}}
 private boolean writeClipboardQuiet(String text){try{ClipboardManager cm=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);if(cm==null)return false;cm.setPrimaryClip(ClipData.newPlainText("store-name",text));return true;}catch(Exception e){return false;}}
 private boolean isPackageInstalled(String pkg){try{getPackageManager().getPackageInfo(pkg,0);return true;}catch(Exception e){return false;}}
 private boolean tryStartUri(String uriText,String pkg){try{Intent intent=new Intent(Intent.ACTION_VIEW,Uri.parse(uriText));if(pkg!=null&&!pkg.isEmpty())intent.setPackage(pkg);intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);if(getPackageManager().resolveActivity(intent,0)==null)return false;startActivity(intent);return true;}catch(Exception e){return false;}}
 private boolean tryStartLauncher(String pkg){try{Intent intent=getPackageManager().getLaunchIntentForPackage(pkg);if(intent==null)return false;intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);startActivity(intent);return true;}catch(Exception e){return false;}}
 private void openMeituan(String id,String name,String poiId){
  String cleanName=name==null?"":name.trim();
  if(cleanName.isEmpty()||cleanName.length()>200){reply(id,null,"店名内容无效，无法跳转");return;}
  String cleanPoi=poiId==null?"":poiId.trim();
  if(!cleanPoi.matches("[1-9][0-9]{0,20}"))cleanPoi="";
  boolean copied=writeClipboardQuiet(cleanName);
  String encoded=Uri.encode(cleanName);
  final String pkgWaimai="com.sankuai.meituan.takeoutnew",pkgMeituan="com.sankuai.meituan";
  String launchedApp=null,launchedMode=null;
  if(isPackageInstalled(pkgWaimai)){
   if(!cleanPoi.isEmpty()&&(tryStartUri("meituanwaimai://waimai.meituan.com/detail?buztype=0&wmpoiid="+cleanPoi+"&restaurant_id="+cleanPoi+"&poi_id="+cleanPoi,pkgWaimai)||tryStartUri("meituanwaimai://waimai.meituan.com/menu?restaurant_id="+cleanPoi+"&poi_id="+cleanPoi,pkgWaimai))){launchedApp="美团外卖";launchedMode="detail";}
   else if(tryStartUri("meituanwaimai://waimai.meituan.com/search?query="+encoded,pkgWaimai)){launchedApp="美团外卖";launchedMode="search";}
   else if(tryStartLauncher(pkgWaimai)){launchedApp="美团外卖";launchedMode="launch";}
  }
  if(launchedApp==null&&isPackageInstalled(pkgMeituan)){
   if(!cleanPoi.isEmpty()&&tryStartUri("imeituan://www.meituan.com/food/poi/detail?id="+cleanPoi,pkgMeituan)){launchedApp="美团";launchedMode="detail";}
   else if(tryStartUri("imeituan://www.meituan.com/search?q="+encoded,pkgMeituan)){launchedApp="美团";launchedMode="search";}
   else if(tryStartLauncher(pkgMeituan)){launchedApp="美团";launchedMode="launch";}
  }
  if(launchedApp==null){
   if(tryStartUri("meituanwaimai://waimai.meituan.com/search?query="+encoded,null)){launchedApp="美团外卖";launchedMode="search";}
   else if(tryStartUri("imeituan://www.meituan.com/search?q="+encoded,null)){launchedApp="美团";launchedMode="search";}
  }
  if(launchedApp==null){reply(id,null,copied?"未检测到美团外卖或美团 App，已复制店名":"未检测到美团外卖或美团 App");return;}
  Toast.makeText(this,"正在打开"+launchedApp+(copied?"（已复制店名）":""),Toast.LENGTH_SHORT).show();
  try{reply(id,new JSONObject().put("app",launchedApp).put("mode",launchedMode).put("copied",copied),null);}catch(Exception e){reply(id,true,null);}
 }
 private void openXiaochan(String id,String name){
  String cleanName=name==null?"":name.trim();
  if(cleanName.isEmpty()||cleanName.length()>200){reply(id,null,"店名内容无效，无法跳转");return;}
  boolean copied=writeClipboardQuiet(cleanName);
  final String pkgXiaochan="com.realtech.xiaocan";
  boolean launched=isPackageInstalled(pkgXiaochan)&&tryStartLauncher(pkgXiaochan);
  if(!launched){reply(id,null,copied?"未检测到小蚕 App，已复制完整店名":"未检测到小蚕 App");return;}
  Toast.makeText(this,"正在打开小蚕"+(copied?"（已复制完整店名）":""),Toast.LENGTH_SHORT).show();
  try{reply(id,new JSONObject().put("app","小蚕").put("mode","launch").put("copied",copied),null);}catch(Exception e){reply(id,true,null);}
 }
 private void openWechat(String id,String name){
  String cleanName=name==null?"":name.trim();
  if(cleanName.isEmpty()||cleanName.length()>200){reply(id,null,"店名内容无效，无法跳转");return;}
  boolean copied=writeClipboardQuiet(cleanName);
  final String pkgWechat="com.tencent.mm";
  boolean launched=isPackageInstalled(pkgWechat)&&tryStartLauncher(pkgWechat);
  if(!launched){reply(id,null,copied?"未检测到微信 App，已复制完整店名":"未检测到微信 App");return;}
  Toast.makeText(this,"正在打开微信"+(copied?"（已复制完整店名）":""),Toast.LENGTH_SHORT).show();
  try{reply(id,new JSONObject().put("app","微信").put("mode","launch").put("copied",copied),null);}catch(Exception e){reply(id,true,null);}
 }
 private void export(String id,JSONObject data){if(exportRequest!=null){reply(id,null,"文件保存已在进行中");return;}exportRequest=id;exportText=data.toString();Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);intent.setType("application/json");intent.putExtra(Intent.EXTRA_TITLE,"waimai-diagnostic.json");try{startActivityForResult(intent,12);}catch(Exception e){exportRequest=null;exportText=null;reply(id,null,"系统没有可用的文件保存程序");}}
 @Override protected void onActivityResult(int request,int result,Intent intent){super.onActivityResult(request,result,intent);if(request==12&&exportRequest!=null){String id=exportRequest,text=exportText;exportRequest=null;exportText=null;if(result!=RESULT_OK||intent==null||intent.getData()==null){reply(id,null,"已取消保存");return;}Uri uri=intent.getData();ioWorker.execute(()->{try(OutputStream out=getContentResolver().openOutputStream(uri,"wt")){if(out==null)throw new IOException();out.write(text.getBytes(StandardCharsets.UTF_8));reply(id,true,null);}catch(Exception e){reply(id,null,"文件保存失败，请重新选择位置");}});}}
 @Override public void onBackPressed(){handleBack();}
 private void handleBack(){if(web==null){moveTaskToBack(true);return;}web.evaluateJavascript("(()=>{const m=document.getElementById('vpn-confirm-modal');if(m&&!m.hidden){const c=document.getElementById('vpn-confirm-cancel');if(c)c.click();else m.hidden=true;return true;}const f=document.getElementById('location-form');if(f&&!f.hidden){f.hidden=true;return true;}return false;})()",closed->{if("true".equals(closed))return;if(queryActive){themedDialog().setMessage("返回桌面？进行中的查询可能被系统中断，已保存的结果保留。").setPositiveButton("返回桌面",(d,w)->moveTaskToBack(true)).setNegativeButton("留在应用",null).show();return;}long now=SystemClock.uptimeMillis();if(now-lastBackPressMs<=2000L){lastBackPressMs=0;moveTaskToBack(true);}else{lastBackPressMs=now;Toast.makeText(this,"再按一次返回桌面",Toast.LENGTH_SHORT).show();}});}
 @Override protected void onDestroy(){dismissUpdateProgress();finishLocation(null,"应用已关闭");Window w=getWindow();if(w!=null)w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);httpWorker.shutdownNow();ioWorker.shutdownNow();if(web!=null){web.removeJavascriptInterface("AndroidNative");web.destroy();web=null;}super.onDestroy();}
}
