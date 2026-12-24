/** 金额格式化：千位分隔 + 两位小数。如 538926.77 -> 538,926.77，-2037 -> -2,037.00 */
export function formatMoney(n: number | string): string {
  const num = Number(n);
  if (!isFinite(num)) return '0.00';
  return num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** 卡号显示：每 4 位加一个 '-'，便于输入识别（存储/提交仍为纯数字） */
export function formatCardNo(raw: string): string {
  return raw.replace(/\D/g, '').replace(/(.{4})/g, '$1-').replace(/-$/, '');
}

/** 卡号去格式化：去掉所有非数字字符 */
export function unformatCardNo(input: string): string {
  return input.replace(/\D/g, '');
}

/** 本地日期格式化：YYYY-MM-DD。避免 toISOString 转 UTC 导致日期提前一天 */
export function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 导出文件名时间戳：YYYY-MM-DD_HH-mm-ss（避免 ":" 非法字符） */
export function formatFileTimestamp(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${formatDate(d)}_${hh}-${mm}-${ss}`;
}

/** 导出文件名段清洗：替换文件名非法字符，去首尾空白 */
export function safeFilePart(s: string): string {
  return (s || '').replace(/[\\/:*?"<>|]/g, '_').trim();
}
