import { useContext, useState } from 'react';
import { Popup, Toast } from 'antd-mobile';
import { TabActiveContext } from './KeepAlive';
import { formatMoney } from '../lib/format';
import { hapticTap } from '../lib/haptic';

interface AmountInputProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** 弹窗标题，默认「金额」 */
  title?: string;
  /** 记账弹窗（TabBar 抬起菜单栏）内使用时置 true，计算键盘贴合菜单栏上端，避免底部被菜单栏遮挡 */
  alignToTabBar?: boolean;
}

/** 严格白名单求值：只允许数字、小数点、四则运算符、括号、空格（字符集受限，无注入风险） */
function safeCalc(expr: string): number | null {
  const s = expr.trim();
  if (!s || !/\d/.test(s)) return null;
  if (!/^[\d.+\-*/() ]+$/.test(s)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const v = Function(`"use strict";return (${s})`)();
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    return v;
  } catch {
    return null;
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// 键盘：label 为显示字符，value 为表达式字符（backspace 为动作）
const KEYS: { label: string; value: string }[] = [
  { label: '7', value: '7' },
  { label: '8', value: '8' },
  { label: '9', value: '9' },
  { label: '÷', value: '/' },
  { label: '4', value: '4' },
  { label: '5', value: '5' },
  { label: '6', value: '6' },
  { label: '×', value: '*' },
  { label: '1', value: '1' },
  { label: '2', value: '2' },
  { label: '3', value: '3' },
  { label: '−', value: '-' },
  { label: '.', value: '.' },
  { label: '0', value: '0' },
  { label: '⌫', value: 'backspace' },
  { label: '+', value: '+' },
];

const keyBase: React.CSSProperties = {
  height: 52,
  borderRadius: 10,
  background: 'var(--fill)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 20,
  fontWeight: 500,
  cursor: 'pointer',
  userSelect: 'none',
};

/**
 * 金额输入：点击显示只读金额，弹出内置计算键盘（替代系统输入法），
 * 支持对已填金额做 + − × ÷ 连续计算，确定后回填结果（保留两位小数）。
 */
export default function AmountInput({ value, onChange, placeholder, title = '金额', alignToTabBar }: AmountInputProps) {
  const isActive = useContext(TabActiveContext);
  const [open, setOpen] = useState(false);
  const [expr, setExpr] = useState('');
  // 弹出后尚未按过键：此时直接按数字/小数点视为输入新金额（丢弃旧值），按运算符则基于旧金额继续算
  const [fresh, setFresh] = useState(false);

  const openPopup = () => {
    setExpr(value || '');
    setFresh(true);
    setOpen(true);
  };

  const press = (k: string) => {
    hapticTap();
    if (fresh) {
      setFresh(false);
      // 直接按数字/小数点：清空旧金额，作为新金额的第一位
      if (/[0-9.]/.test(k)) setExpr('');
    }
    setExpr((prev) => {
      if (k === 'backspace') return prev.slice(0, -1);
      // 当前数字段（最后一个运算符之后的部分）
      const seg = prev.match(/[0-9.]*$/)?.[0] ?? '';
      if (k === '.') {
        // 当前数字段已含小数点则忽略，避免出现 1.2.3
        if (seg.includes('.')) return prev;
        return prev + '.';
      }
      if (/[0-9]/.test(k)) {
        // 小数位已满两位则忽略：金额不允许超过两位小数
        if (seg.includes('.') && seg.length - seg.indexOf('.') - 1 >= 2) return prev;
        return prev + k;
      }
      if ('+-*/'.includes(k)) {
        if (!prev) return prev; // 空表达式不能以运算符开头
        if ('+-*/'.includes(prev[prev.length - 1])) return prev.slice(0, -1) + k; // 连续按运算符时替换
        return prev + k;
      }
      return prev + k;
    });
  };

  const confirm = () => {
    // 清空后直接确定：默认按金额 0 处理
    if (!expr.trim()) {
      onChange('0.00');
      setOpen(false);
      return;
    }
    const r = safeCalc(expr);
    if (r == null) {
      Toast.show({ content: '请输入有效金额' });
      return;
    }
    onChange(round2(r).toFixed(2));
    setOpen(false);
  };

  const result = safeCalc(expr);
  const hasOp = /[+\-*/]/.test(expr);
  const displayExpr = expr.replace(/\//g, '÷').replace(/\*/g, '×').replace(/-/g, '−');

  return (
    <>
      {/* 只读金额：点击弹出计算键盘 */}
      <div
        onClick={openPopup}
        style={{
          fontSize: 28,
          fontWeight: 700,
          lineHeight: '38px',
          minHeight: 38,
          color: value ? 'var(--text)' : 'var(--text-secondary)',
          cursor: 'pointer',
        }}
      >
        {value || placeholder || '0.00'}
      </div>

      <Popup
        visible={open}
        onMaskClick={() => setOpen(false)}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
        bodyStyle={{
          borderTopLeftRadius: 12,
          borderTopRightRadius: 12,
          ...(alignToTabBar ? { bottom: 'calc(50px + env(safe-area-inset-bottom))' } : undefined),
        }}
      >
        <div style={{ padding: 16, paddingBottom: alignToTabBar ? 16 : 'max(16px, env(safe-area-inset-bottom))' }}>
          <div
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}
          >
            <span style={{ fontWeight: 600, fontSize: 15 }}>{title}</span>
            <span
              onClick={() => setOpen(false)}
              style={{ color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer' }}
            >
              关闭
            </span>
          </div>

          {/* 显示区：有运算符时上方显示计算过程，下方显示实时结果 */}
          <div
            style={{
              background: 'var(--fill)',
              borderRadius: 10,
              padding: '12px 16px',
              marginBottom: 12,
              minHeight: 88,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
            }}
          >
            {hasOp && (
              <div
                style={{
                  fontSize: 15,
                  color: 'var(--text-secondary)',
                  minHeight: 22,
                  textAlign: 'right',
                  wordBreak: 'break-all',
                }}
              >
                {displayExpr}
              </div>
            )}
            <div style={{ fontSize: 34, fontWeight: 700, textAlign: 'right', lineHeight: 1.2 }}>
              {result != null ? formatMoney(result) : '0.00'}
            </div>
          </div>

          {/* 计算键盘 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {KEYS.map((k) => (
              <div key={k.value} style={keyBase} onClick={() => press(k.value)}>
                {k.label}
              </div>
            ))}
          </div>

          {/* 底部：清除 / 确定 */}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <div
              style={{ ...keyBase, flex: 1, fontSize: 18 }}
              onClick={() => {
                hapticTap();
                setExpr('');
              }}
            >
              清除
            </div>
            <div
              style={{
                ...keyBase,
                flex: 1,
                fontSize: 18,
                fontWeight: 600,
                background: 'var(--primary)',
                color: '#fff',
              }}
              onClick={() => {
                hapticTap();
                confirm();
              }}
            >
              确定
            </div>
          </div>
        </div>
      </Popup>
    </>
  );
}
