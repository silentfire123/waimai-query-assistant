package local.waimai.assistant;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import javax.net.ssl.HttpsURLConnection;

final class Upstream {
 private static final ConcurrentHashMap<String,HttpsURLConnection> activeRequests=new ConcurrentHashMap<>();
 private static final Set<String> cancelledIds=Collections.newSetFromMap(new ConcurrentHashMap<>());
 static void cancel(String requestId){
  if(requestId==null||requestId.isEmpty())return;
  if(cancelledIds.size()>64)cancelledIds.clear();
  cancelledIds.add(requestId);
  HttpsURLConnection conn=activeRequests.remove(requestId);
  if(conn!=null){try{conn.disconnect();}catch(Exception ignored){}}
 }
 static JSONObject request(String url,String method,JSONObject headers,String body) throws Exception {
  return request(null,url,method,headers,body);
 }
 static JSONObject request(String requestId,String url,String method,JSONObject headers,String body) throws Exception {
  if(requestId!=null&&cancelledIds.remove(requestId))throw new IOException("Request cancelled");
  HttpsURLConnection c=(HttpsURLConnection)new URL(url).openConnection();
  if(requestId!=null){
   activeRequests.put(requestId,c);
   if(cancelledIds.remove(requestId)){activeRequests.remove(requestId,c);c.disconnect();throw new IOException("Request cancelled");}
  }
  c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(20000);c.setRequestMethod(method);c.setUseCaches(false);
  final long deadline=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(35);
  try {
   Iterator<String> names=headers.keys();while(names.hasNext()){String name=names.next(),value=headers.getString(name);if(!name.matches("[A-Za-z0-9-]{1,64}")||value.length()>8192||value.contains("\r")||value.contains("\n")||name.equalsIgnoreCase("host")||name.equalsIgnoreCase("cookie")||name.equalsIgnoreCase("authorization"))throw new SecurityException("Invalid header");c.setRequestProperty(name,value);}
   if(method.equals("POST")){byte[] bytes=body.getBytes(StandardCharsets.UTF_8);if(bytes.length>131072)throw new IOException("Request too large");c.setDoOutput(true);c.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=c.getOutputStream()){out.write(bytes);}}
   int status=c.getResponseCode();InputStream source=status>=400?c.getErrorStream():c.getInputStream();ByteArrayOutputStream data=new ByteArrayOutputStream();
   if(source!=null)try(InputStream in=source){byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){if(System.nanoTime()>deadline)throw new IOException("Total request timeout");if(data.size()+n>4*1024*1024)throw new IOException("Response too large");data.write(b,0,n);}}
   JSONObject h=new JSONObject();
   String encKey=c.getHeaderField("encrypt-key");
   if(encKey==null)encKey=c.getHeaderField("Encrypt-Key");
   if(encKey!=null&&!encKey.isEmpty())h.put("encrypt-key",encKey);
   return new JSONObject().put("status",status).put("headers",h).put("body",new String(data.toByteArray(),StandardCharsets.UTF_8));
  } finally {
   if(requestId!=null){activeRequests.remove(requestId,c);cancelledIds.remove(requestId);}
   c.disconnect();
  }
 }
 static JSONObject browserRequest(JSONObject input,JSONObject secrets) throws Exception {
  return browserRequest(null,input,secrets);
 }
 static JSONObject browserRequest(String requestId,JSONObject input,JSONObject secrets) throws Exception {
  String url=input.getString("url"),method=input.optString("method","GET");
  JSONObject rawHeaders=input.optJSONObject("headers");
  JSONObject headers=rawHeaders==null?new JSONObject():new JSONObject(rawHeaders.toString());
  NetworkPolicy.check(url,method,headers.optString("methodname"));
  String host=URI.create(url).getHost();
  if(secrets!=null){
   if("xxyx-client-api.xiaoxiaoyouxuan.com".equals(host)){
    String xx=secrets.optString("XX_TOKEN","").trim();
    if(!xx.isEmpty())headers.put("xx-token",xx);
   }else if("fz-gateway.waimaimingtang.com".equals(host)||"wmapp-api-v2.waimaimingtang.com".equals(host)){
    String wm=secrets.optString("WM_TOKEN","").trim();
    if(!wm.isEmpty())headers.put("token",wm);
   }
  }
  return request(requestId,url,method,headers,input.optString("body",""));
 }
}
