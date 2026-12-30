package local.waimai.assistant;
import java.net.URI;
public final class NetworkPolicy {
 public static void check(String value,String method,String rpc) {
  URI u=URI.create(value);
  if(!"https".equals(u.getScheme())||u.getUserInfo()!=null||(u.getPort()!=-1&&u.getPort()!=443)||u.getFragment()!=null)throw new SecurityException("Only exact HTTPS upstreams");
  String host=u.getHost(),p=u.getRawPath();
  if(p==null||p.contains(".."))throw new SecurityException("Invalid path");
  if("gw.xiaocantech.com".equals(host)&&"/rpc".equals(p)&&u.getRawQuery()==null&&"POST".equals(method)&&("FusionService.GetFeedPromotions".equals(rpc)||"SilkwormRcsService.MeituanShangjinGetPoiList".equals(rpc)||"SilkwormLbsService.Suggestion".equals(rpc)))return;
  if("xxyx-client-api.xiaoxiaoyouxuan.com".equals(host)&&"/client/index/task/list/v2".equals(p)&&"GET".equals(method))return;
  if("fz-gateway.waimaimingtang.com".equals(host)&&"/api/api/v2/index/newServiceConfig".equals(p)&&u.getRawQuery()==null&&"POST".equals(method))return;
  if("wmapp-api-v2.waimaimingtang.com".equals(host)&&"/api/bwc/waimaimt-web-bwc/shopIndex/getShopList".equals(p)&&u.getRawQuery()==null&&"POST".equals(method))return;
  throw new SecurityException("Unsupported upstream operation");
 }
}
