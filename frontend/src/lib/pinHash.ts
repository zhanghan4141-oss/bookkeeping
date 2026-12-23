/**
 * PIN 哈希：SHA-256（加盐），不存明文。
 * WebView（https://localhost）与 localhost 均为安全上下文，crypto.subtle 可用；
 * 极端环境下退化为简单哈希（仅保证不存明文，不追求密码学强度——PIN 空间本身很小）。
 */
export async function hashPin(pin: string): Promise<string> {
  const salted = 'bookkeeping-pin:' + pin;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(salted);
    const buf = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // FNV-1a 降级方案
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < salted.length; i++) {
    h1 ^= salted.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ salted.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return `fnv:${h1.toString(16)}${h2.toString(16)}`;
}
