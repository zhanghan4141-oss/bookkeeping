import { Dialog } from 'antd-mobile';
import type { ReactNode } from 'react';
import { pushOverlay } from './overlayStack';

type ConfirmProps = {
  title?: ReactNode;
  content?: ReactNode;
  confirmText?: ReactNode;
  cancelText?: ReactNode;
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void | Promise<void>;
};

/**
 * 与 antd-mobile 的 Dialog.confirm 同用法，但会把「关闭函数」注册进 overlayStack，
 * 让 Android 返回键先关掉确认框（等价于取消），而不是直接退页面 / 被空占位吞掉。
 */
export function confirm(props: ConfirmProps): void {
  let settled = false;
  let unregister = () => {};

  const handler = Dialog.show({
    title: props.title,
    content: props.content,
    closeOnAction: true,
    // 通过返回键（handler.close）或关闭按钮「未选择」就关闭 → 视为取消
    onClose: () => {
      if (!settled) {
        settled = true;
        props.onCancel?.();
      }
    },
    afterClose: () => {
      unregister();
    },
    actions: [
      [
        {
          key: 'cancel',
          text: props.cancelText ?? '取消',
          onClick: async () => {
            if (settled) return;
            settled = true;
            await props.onCancel?.();
          },
        },
        {
          key: 'confirm',
          text: props.confirmText ?? '确定',
          bold: true,
          onClick: async () => {
            if (settled) return;
            settled = true;
            await props.onConfirm?.();
          },
        },
      ],
    ],
  });

  unregister = pushOverlay(() => handler.close());
}
