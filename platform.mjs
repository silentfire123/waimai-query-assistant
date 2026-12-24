// Node adapter. Android packages platform.android.mjs under this same module name.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
export const md5 = value => crypto.createHash('md5').update(value).digest('hex');
export const sha256Hex = value => crypto.createHash('sha256').update(String(value ?? '')).digest('hex');
export const randomUUID = () => crypto.randomUUID();
export const getConfig = key => process.env[key];
export const fetchUpstream = (...args) => globalThis.fetch(...args);
export function aesCbcDecryptBase64(cipherBase64, keyUtf8, ivUtf8) {
  const key = Buffer.from(String(keyUtf8), 'utf8');
  const iv = Buffer.from(String(ivUtf8), 'utf8');
  const algo = key.length === 16 ? 'aes-128-cbc' : key.length === 24 ? 'aes-192-cbc' : 'aes-256-cbc';
  const decipher = crypto.createDecipheriv(algo, key, iv);
  return Buffer.concat([decipher.update(Buffer.from(String(cipherBase64), 'base64')), decipher.final()]).toString('utf8');
}
export function aesEcbEncryptBase64(plainUtf8, keyUtf8) {
  const key = Buffer.from(String(keyUtf8), 'utf8');
  const algo = key.length === 16 ? 'aes-128-ecb' : key.length === 24 ? 'aes-192-ecb' : 'aes-256-ecb';
  const cipher = crypto.createCipheriv(algo, key, null);
  return Buffer.concat([cipher.update(Buffer.from(String(plainUtf8), 'utf8')), cipher.final()]).toString('base64');
}
export function aesEcbDecryptBase64(cipherBase64, keyUtf8) {
  const key = Buffer.from(String(keyUtf8), 'utf8');
  const algo = key.length === 16 ? 'aes-128-ecb' : key.length === 24 ? 'aes-192-ecb' : 'aes-256-ecb';
  const decipher = crypto.createDecipheriv(algo, key, null);
  return Buffer.concat([decipher.update(Buffer.from(String(cipherBase64), 'base64')), decipher.final()]).toString('utf8');
}
export function rsaEncryptBase64(plainUtf8, publicKeyPem) {
  return crypto.publicEncrypt(
    { key: String(publicKeyPem), padding: crypto.constants.RSA_PKCS1_PADDING },
    Buffer.from(String(plainUtf8), 'utf8'),
  ).toString('base64');
}
export function rsaDecryptBase64(cipherBase64, privateKeyPem) {
  // Node 22+ 默认禁用 privateDecrypt 的 RSA_PKCS1_PADDING (CVE-2023-46809)，
  // 使用 RSA_NO_PADDING + 标准 PKCS#1 v1.5 (0x00 0x02 ... 0x00) 解包兼容所有 Node 版本。
  const raw = crypto.privateDecrypt(
    { key: String(privateKeyPem), padding: crypto.constants.RSA_NO_PADDING },
    Buffer.from(String(cipherBase64), 'base64'),
  );
  if (raw.length < 11 || raw[0] !== 0x00 || raw[1] !== 0x02) throw new Error('Invalid RSA PKCS#1 v1.5 block');
  const sep = raw.indexOf(0x00, 2);
  if (sep < 10) throw new Error('Invalid RSA PKCS#1 v1.5 separator');
  return raw.subarray(sep + 1).toString('utf8');
}
export async function readLegacyLocation() {
  const config=JSON.parse(await fs.readFile(path.resolve(root,process.env.XC_CONFIG ?? '../waimai-helper/config.json'),'utf8'));
  return config.addresses?.find(a=>a.id===config.activeId);
}
export async function readResourceJson(name) {
  if(!['cities.json','demo-input.json'].includes(name)) throw Error('Unsupported resource');
  return JSON.parse(await fs.readFile(path.join(root,name),'utf8'));
}
