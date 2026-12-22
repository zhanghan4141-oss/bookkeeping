/**
 * 按键触觉反馈：App（Capacitor）内触发轻微震动，网页端无感（不影响输入）。
 * 用于金额计算键盘、日期快捷按钮等高频轻点场景。
 */
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

export function hapticTap() {
  if (!Capacitor.isNativePlatform()) return;
  Haptics.impact({ style: ImpactStyle.Light }).catch(() => {
    // 权限/设备不支持时静默忽略
  });
}
