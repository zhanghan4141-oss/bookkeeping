/** 全局请求 pending 计数器（统计写请求 + 导出/下载类请求；普通 GET 查询不闪圈） */
let pending = 0;
/** 当前在途请求的提示文字栈（先进先出，取栈顶展示最新一次操作提示） */
const labels: string[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

/** 请求开始时登记：pending+1；带 label 则记录操作提示文字（如「正在导入...」） */
export const beginRequest = (label?: string) => {
  pending += 1;
  if (label) labels.push(label);
  emit();
};
/** 请求结束时注销，label 栈同步弹出 */
export const endRequest = () => {
  pending = Math.max(0, pending - 1);
  if (labels.length) labels.pop();
  emit();
};
export const getPending = () => pending;
/** 最近一个在途请求的提示文字（无则返回 undefined → 用默认文案） */
export const getPendingLabel = () => (labels.length ? labels[labels.length - 1] : undefined);
/** 订阅 pending 变化，返回取消订阅函数 */
export const onPendingChange = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};