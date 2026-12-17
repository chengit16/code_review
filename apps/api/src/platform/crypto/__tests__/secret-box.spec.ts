import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, maskSecret } from '../secret-box';

describe('SecretBox AES-256-GCM 加解密', () => {
  const masterKey = 'unit-test-master-secret-key-00000001';

  it('往返加解密保持明文一致且每次密文随机不同', () => {
    const plain = 'sk-bailian-demo-1234567890abcdef';
    const first = encryptSecret(plain, masterKey);
    const second = encryptSecret(plain, masterKey);

    expect(first).not.toBe(second);
    expect(first).not.toContain(plain);
    expect(decryptSecret(first, masterKey)).toBe(plain);
    expect(decryptSecret(second, masterKey)).toBe(plain);
  });

  it('密文被篡改或密钥不匹配时拒绝解密', () => {
    const encrypted = encryptSecret('sk-secret-key-value', masterKey);
    expect(() =>
      decryptSecret(encrypted, 'another-master-secret-key-00000002'),
    ).toThrow();
    const parts = encrypted.split(':');
    const payload = parts[3] ?? '';
    const flipped = (payload[0] === 'A' ? 'B' : 'A') + payload.slice(1);
    const tampered = [parts[0], parts[1], parts[2], flipped].join(':');
    expect(() => decryptSecret(tampered, masterKey)).toThrow();
  });

  it('maskSecret 只保留头尾少量脱敏提示', () => {
    expect(maskSecret('sk-1234567890abcd')).toBe('sk-1••••abcd');
    expect(maskSecret('short')).toBe('••••••');
  });
});
