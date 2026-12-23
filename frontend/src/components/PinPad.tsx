import { useEffect, useState } from 'react';
import { hapticTap } from '../lib/haptic';

export const PIN_LENGTH = 4;

/**
 * 数字密码键盘（4 位）：输入满 4 位自动提交 onComplete(pin)。
 * 出错时父组件通过更换 key 重置（受控重置避免内部状态同步问题）。
 */
export default function PinPad({
  onComplete,
  error = false,
}: {
  onComplete: (pin: string) => void;
  error?: boolean;
}) {
  const [digits, setDigits] = useState('');

  // error 变化（校验失败）时清空重输
  useEffect(() => {
    if (error) setDigits('');
  }, [error]);

  const press = (d: string) => {
    hapticTap();
    setDigits((prev) => {
      const next = (prev + d).slice(0, PIN_LENGTH);
      if (next.length === PIN_LENGTH) {
        // 稍延迟提交，让最后一个圆点先显示出来
        setTimeout(() => onComplete(next), 120);
      }
      return next;
    });
  };

  const backspace = () => {
    hapticTap();
    setDigits((prev) => prev.slice(0, -1));
  };

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];

  return (
    <div style={{ width: '100%', maxWidth: 280 }}>
      {/* 圆点指示器 */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          gap: 16,
          marginBottom: 24,
          height: 16,
          transition: 'transform 0.1s',
          transform: error ? 'translateX(0)' : undefined,
        }}
      >
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span
            key={i}
            style={{
              width: 12,
              height: 12,
              borderRadius: '50%',
              border: '1.5px solid',
              borderColor: error ? 'var(--expense)' : 'var(--text-secondary)',
              background: i < digits.length ? (error ? 'var(--expense)' : 'var(--primary)') : 'transparent',
              transition: 'background 0.1s',
            }}
          />
        ))}
      </div>

      {/* 键盘 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14 }}>
        {keys.map((k, i) =>
          k === '' ? (
            <span key={i} />
          ) : (
            <div
              key={i}
              role="button"
              onClick={() => (k === '⌫' ? backspace() : press(k))}
              style={{
                height: 52,
                borderRadius: '50%',
                background: 'var(--fill)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 20,
                fontWeight: 600,
                color: 'var(--text)',
                cursor: 'pointer',
                userSelect: 'none',
              }}
            >
              {k}
            </div>
          ),
        )}
      </div>
    </div>
  );
}
