package local.waimai.assistant;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

// Upstream protocol signing & encryption/decryption only, not local storage.
public final class ProtocolCrypto {
 public static String md5(String value) throws Exception {
  byte[] d=MessageDigest.getInstance("MD5").digest(value.getBytes(StandardCharsets.UTF_8));
  StringBuilder b=new StringBuilder();for(byte v:d)b.append(String.format("%02x",v&255));return b.toString();
 }
 public static String sha256Hex(String value) throws Exception {
  byte[] d=MessageDigest.getInstance("SHA-256").digest((value==null?"":value).getBytes(StandardCharsets.UTF_8));
  StringBuilder b=new StringBuilder();for(byte v:d)b.append(String.format("%02x",v&255));return b.toString();
 }
 public static String aesCbcDecrypt(String cipherBase64,String keyUtf8,String ivUtf8) throws Exception {
  byte[] keyBytes=keyUtf8.getBytes(StandardCharsets.UTF_8),ivBytes=ivUtf8.getBytes(StandardCharsets.UTF_8);
  Cipher cipher=Cipher.getInstance("AES/CBC/PKCS5Padding");
  cipher.init(Cipher.DECRYPT_MODE,new SecretKeySpec(keyBytes,"AES"),new IvParameterSpec(ivBytes));
  byte[] plain=cipher.doFinal(Base64.getDecoder().decode(cipherBase64));
  return new String(plain,StandardCharsets.UTF_8);
 }
 public static String aesEcbEncrypt(String plainUtf8,String keyUtf8) throws Exception {
  Cipher cipher=Cipher.getInstance("AES/ECB/PKCS5Padding");
  cipher.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(keyUtf8.getBytes(StandardCharsets.UTF_8),"AES"));
  return Base64.getEncoder().encodeToString(cipher.doFinal(plainUtf8.getBytes(StandardCharsets.UTF_8)));
 }
 public static String aesEcbDecrypt(String cipherBase64,String keyUtf8) throws Exception {
  Cipher cipher=Cipher.getInstance("AES/ECB/PKCS5Padding");
  cipher.init(Cipher.DECRYPT_MODE,new SecretKeySpec(keyUtf8.getBytes(StandardCharsets.UTF_8),"AES"));
  return new String(cipher.doFinal(Base64.getDecoder().decode(cipherBase64)),StandardCharsets.UTF_8);
 }
 public static String rsaEncrypt(String plainUtf8,String publicKeyPem) throws Exception {
  String cleaned=publicKeyPem.replace("-----BEGIN PUBLIC KEY-----","").replace("-----END PUBLIC KEY-----","").replaceAll("\\s","");
  PublicKey pub=KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(cleaned)));
  Cipher cipher=Cipher.getInstance("RSA/ECB/PKCS1Padding");
  cipher.init(Cipher.ENCRYPT_MODE,pub);
  return Base64.getEncoder().encodeToString(cipher.doFinal(plainUtf8.getBytes(StandardCharsets.UTF_8)));
 }
 public static String rsaDecrypt(String cipherBase64,String privateKeyPem) throws Exception {
  String cleaned=privateKeyPem.replace("-----BEGIN PRIVATE KEY-----","").replace("-----END PRIVATE KEY-----","").replaceAll("\\s","");
  PrivateKey priv=KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(cleaned)));
  Cipher cipher=Cipher.getInstance("RSA/ECB/PKCS1Padding");
  cipher.init(Cipher.DECRYPT_MODE,priv);
  return new String(cipher.doFinal(Base64.getDecoder().decode(cipherBase64)),StandardCharsets.UTF_8);
 }
}
