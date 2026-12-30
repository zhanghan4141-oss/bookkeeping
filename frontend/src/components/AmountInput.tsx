import { useContext, useEffect, useRef, useState } from 'react';
import { Popup, Toast } from 'antd-mobile';
import { TabActiveContext } from './KeepAlive';
import { hapticTap } from '../lib/haptic';
import { usePopupBack } from '../hooks/usePopupBack';

interface AmountInputProps {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** 记账弹窗（TabBar 抬起菜单栏）内使用时置 true，计算键盘贴合菜单栏上端，避免底部被菜单栏遮挡 */
  alignToTabBar?: boolean;
  /** 变为 true 时自动弹出计算键盘（记一笔打开即聚焦金额），变为 false 时收起 */
  autoOpen?: boolean;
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

// 金额显示：整数去掉小数位（15），非整数保留两位（15.50）
const fmtAmount = (n: number) => {
  const r = round2(n);
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
};

// 键盘：经典计算器布局（参考 iOS / Google 计算器）——
// 最右列为运算符列（÷ × − + 与底部「确定」），0 与「清除」各占两格。
type KeyDef = {
  label: string;
  value: string; // 表达式字符；'backspace' / 'clear' / 'confirm' 为动作
  span?: 2;
  tone?: 'op' | 'confirm';
};

const ROWS: KeyDef[][] = [
  [
    { label: '清除', value: 'clear', span: 2 },
    { label: '⌫', value: 'backspace' },
    { label: '÷', value: '/', tone: 'op' },
  ],
  [
    { label: '7', value: '7' },
    { label: '8', value: '8' },
    { label: '9', value: '9' },
    { label: '×', value: '*', tone: 'op' },
  ],
  [
    { label: '4', value: '4' },
    { label: '5', value: '5' },
    { label: '6', value: '6' },
    { label: '−', value: '-', tone: 'op' },
  ],
  [
    { label: '1', value: '1' },
    { label: '2', value: '2' },
    { label: '3', value: '3' },
    { label: '+', value: '+', tone: 'op' },
  ],
  [
    { label: '0', value: '0', span: 2 },
    { label: '.', value: '.' },
    { label: '确定', value: 'confirm', tone: 'confirm' },
  ],
];

const keyBase: React.CSSProperties = {
  height: 44,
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
 * 支持对已填金额做 + − × ÷ 连续计算，点「确定」或关闭弹窗（蒙层/返回键）时回填有效结果（保留两位小数）。
 */
export default function AmountInput({ value, onChange, placeholder, alignToTabBar, autoOpen }: AmountInputProps) {
  const isActive = useContext(TabActiveContext);
  const [open, setOpen] = useState(false);
  const [expr, setExpr] = useState('');
  // 弹出后尚未按过键：此时直接按数字/小数点视为输入新金额（丢弃旧值），按运算符则基于旧金额继续算
  const [fresh, setFresh] = useState(false);

  // 关闭弹窗（蒙层/返回键）：表达式是有效金额就直接回填，不再要求点「确定」
  const closeAndCommit = () => {
    if (expr.trim()) {
      const r = safeCalc(expr);
      if (r != null) onChange(fmtAmount(r));
    }
    setOpen(false);
  };

  // 返回键先关计算键盘，再关外层弹窗/退页面
  usePopupBack(open, closeAndCommit);

  const amountRef = useRef<HTMLDivElement>(null);

  // 计算器弹出后，把金额滚动到计算器上方，避免小屏被底部键盘遮挡
  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      amountRef.current?.scrollIntoView({ block: 'start' });
    });
  }, [open]);

  const openPopup = () => {
    setExpr(value || '');
    setFresh(true);
    setOpen(true);
  };

  // 自动弹出/收起：记一笔打开时聚焦金额弹出计算键盘，关闭时收起
  const prevAutoOpenRef = useRef(autoOpen);
  useEffect(() => {
    if (autoOpen && !prevAutoOpenRef.current) {
      setExpr(value || '');
      setFresh(true);
      setOpen(true);
    } else if (!autoOpen) {
      setOpen(false);
    }
    prevAutoOpenRef.current = autoOpen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen]);

  const press = (k: KeyDef) => {
    hapticTap();
    if (k.value === 'clear') {
      setExpr('');
      return;
    }
    if (k.value === 'confirm') {
      confirm();
      return;
    }
    const v = k.value;
    if (fresh) {
      setFresh(false);
      // 直接按数字/小数点：清空旧金额，作为新金额的第一位
      if (/[0-9.]/.test(v)) setExpr('');
    }
    setExpr((prev) => {
      if (v === 'backspace') return prev.slice(0, -1);
      // 当前数字段（最后一个运算符之后的部分）
      const seg = prev.match(/[0-9.]*$/)?.[0] ?? '';
      if (v === '.') {
        // 当前数字段已含小数点则忽略，避免出现 1.2.3
        if (seg.includes('.')) return prev;
        return prev + '.';
      }
      if (/[0-9]/.test(v)) {
        // 小数位已满两位则忽略：金额不允许超过两位小数
        if (seg.includes('.') && seg.length - seg.indexOf('.') - 1 >= 2) return prev;
        return prev + v;
      }
      if ('+-*/'.includes(v)) {
        if (!prev) return prev; // 空表达式不能以运算符开头
        if ('+-*/'.includes(prev[prev.length - 1])) return prev.slice(0, -1) + v; // 连续按运算符时替换
        return prev + v;
      }
      return prev + v;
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
    onChange(fmtAmount(r));
    setOpen(false);
  };

  const displayExpr = expr.replace(/\//g, '÷').replace(/\*/g, '×').replace(/-/g, '−');
  const result = safeCalc(expr);
  const hasOp = /[+\-*/]/.test(expr);

  return (
    <>
      {/* 只读金额：点击弹出计算键盘；输入时把「过程=结果」回显到输入框，点「确定」回填结果 */}
      <div ref={amountRef} onClick={openPopup} style={{ cursor: 'pointer' }}>
        {open ? (
          <div style={{ fontSize: 28, fontWeight: 700, lineHeight: '38px', minHeight: 38, color: 'var(--text)', textAlign: 'left', wordBreak: 'break-all' }}>
            {!expr ? '0.00' : hasOp && result != null ? `${displayExpr}=${fmtAmount(result)}` : displayExpr}
          </div>
        ) : (
          <div style={{ fontSize: 28, fontWeight: 700, lineHeight: '38px', minHeight: 38, color: value ? 'var(--text)' : 'var(--text-secondary)' }}>
            {value || placeholder || '0.00'}
          </div>
        )}
      </div>

      <Popup
        visible={open}
        onMaskClick={closeAndCommit}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
        bodyStyle={{
          borderTopLeftRadius: 12,
          borderTopRightRadius: 12,
          ...(alignToTabBar ? { bottom: 'calc(50px + env(safe-area-inset-bottom))' } : undefined),
        }}
      >
        <div style={{ padding: 16, paddingBottom: alignToTabBar ? 16 : 'max(16px, env(safe-area-inset-bottom))' }}>
          {/* 计算键盘：4 列，运算符在最右列，0 与清除占两格 */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {ROWS.map((row, ri) => (
              <div key={ri} style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                {row.map((k) => (
                  <div
                    key={k.label}
                    onClick={() => press(k)}
                    style={{
                      ...keyBase,
                      gridColumn: k.span === 2 ? 'span 2' : undefined,
                      ...(k.tone === 'op'
                        ? { background: 'var(--primary-weak)', color: 'var(--primary)', fontWeight: 600 }
                        : k.tone === 'confirm'
                          ? { background: 'var(--primary)', color: '#fff', fontWeight: 600 }
                          : undefined),
                    }}
                  >
                    {k.label}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </Popup>
    </>
  );
}
