package local.waimai.assistant;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

// Upstream request header signing only, not local storage.
public final class ProtocolCrypto {
 public static String md5(String value) throws Exception {byte[] d=MessageDigest.getInstance("MD5").digest(value.getBytes(StandardCharsets.UTF_8));StringBuilder b=new StringBuilder();for(byte v:d)b.append(String.format("%02x",v&255));return b.toString();}
}
