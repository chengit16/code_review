import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { env } from '../../config/env';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const VERSION_PREFIX = 'v1';

function deriveKey(secret?: string): Buffer {
  const material = secret ?? env.SECRET_ENCRYPTION_KEY ?? env.JWT_ACCESS_SECRET;
  return createHash('sha256').update(material, 'utf8').digest();
}

/** 使用 AES-256-GCM 加密敏感凭据（如模型 API Key），输出带版本前缀的密文串。 */
export function encryptSecret(plaintext: string, masterKey?: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, deriveKey(masterKey), iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    VERSION_PREFIX,
    iv.toString('base64'),
    tag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

/** 解密由 encryptSecret 生成的密文串；格式不合法或密文被篡改时抛错。 */
export function decryptSecret(ciphertext: string, masterKey?: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error('密文格式无效');
  }
  const iv = Buffer.from(parts[1] ?? '', 'base64');
  const tag = Buffer.from(parts[2] ?? '', 'base64');
  const payload = Buffer.from(parts[3] ?? '', 'base64');
  const decipher = createDecipheriv(ALGORITHM, deriveKey(masterKey), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload), decipher.final()]).toString(
    'utf8',
  );
}

/** 生成用于界面只读回显的脱敏摘要，严禁返回明文凭据。 */
export function maskSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length >= 12) {
    return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
  }
  if (trimmed.length >= 6) {
    return `${trimmed.slice(0, 2)}••••${trimmed.slice(-2)}`;
  }
  return '••••••';
}
