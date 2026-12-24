import { useEffect, useRef, useState } from 'react';
import { Toast } from 'antd-mobile';
import { hapticTap } from '../lib/haptic';

type Props = {
  /** 当前名称 */
  value: string;
  /** 保存：抛错则保持编辑态（外部 Toast 可省略，这里兜底提示） */
  onSave: (name: string) => Promise<void> | void;
  /** 无编辑权限时传 false：点击无反应 */
  editable?: boolean;
  /** 空值提示文案 */
  emptyToast?: string;
  /** 展示样式（外层 span 上的额外样式） */
  style?: React.CSSProperties;
  className?: string;
  /** 点击文字本身是否触发编辑（默认 true）；设 false 时需外部通过 startEditing 控制 */
  clickToEdit?: boolean;
  /** 外部控制编辑态：传入 true 进入编辑、false 退出；编辑结束（保存/取消）时回调 onEditEnd 归位 */
  startEditing?: boolean;
  onEditEnd?: () => void;
};

/**
 * 双击即改名称：双击文字原地变为多行自适应输入框（自动聚焦/全选），回车或失焦保存，Esc 取消。
 * 用于标题栏/卡片上的名称快速修改；长内容编辑时自动多行撑开，看得全。
 * clickToEdit=false 时点击文字不编辑（行点击另有用途，如切换空间），由外部 startEditing 触发。
 */
export default function InlineEditName({
  value,
  onSave,
  editable = true,
  emptyToast = '名称不能为空',
  style,
  className,
  clickToEdit = true,
  startEditing,
  onEditEnd,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // 外部触发进入/退出编辑
  useEffect(() => {
    if (startEditing === true) setEditing(true);
  }, [startEditing]);
  useEffect(() => {
    if (editing) {
      // 聚焦并全选，方便直接输入覆盖
      requestAnimationFrame(() => {
        const el = textRef.current;
        if (!el) return;
        el.focus();
        el.select();
        // 按当前内容撑开高度
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
      });
    }
  }, [editing]);

  // 外部 value 变化（保存成功/别处改动）时同步草稿
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  // 结束编辑（保存成功/取消/无变化）时通知外部归位
  const endEdit = () => {
    setEditing(false);
    onEditEnd?.();
  };

  const commit = async () => {
    const name = draft.trim();
    if (!name) {
      Toast.show({ content: emptyToast });
      return;
    }
    if (name === value) {
      endEdit();
      return;
    }
    try {
      await onSave(name);
      endEdit();
    } catch (e: any) {
      Toast.show({ content: e?.response?.data?.message ?? '保存失败' });
    }
  };

  if (!editable) {
    return <span className={className} style={style}>{value}</span>;
  }

  // textarea 自适应高度：按内容行数撑开（看不全长名称时多行显示）
  const resize = (el: HTMLTextAreaElement) => {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  if (editing) {
    return (
      <textarea
        ref={textRef}
        value={draft}
        rows={1}
        onChange={(e) => {
          setDraft(e.target.value);
          resize(e.target);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          // Enter 保存；Shift+Enter 输入换行（名称本身通常单行，但编辑长文本时可看全）
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            commit();
          }
          if (e.key === 'Escape') endEdit();
        }}
        style={{
          fontSize: 'inherit',
          fontWeight: 'inherit',
          lineHeight: 'inherit',
          color: 'var(--text)',
          background: 'var(--fill)',
          border: '1px solid var(--primary)',
          borderRadius: 6,
          padding: '2px 6px',
          outline: 'none',
          resize: 'none',
          overflow: 'hidden',
          maxWidth: '100%',
          width: '100%',
          boxSizing: 'border-box',
          display: 'block',
          ...style,
        }}
      />
    );
  }

  return (
    <span
      className={className}
      style={{ ...style, cursor: clickToEdit ? 'pointer' : undefined }}
      onDoubleClick={(e) => {
        if (!clickToEdit) return;
        e.stopPropagation();
        hapticTap();
        setDraft(value);
        setEditing(true);
      }}
    >
      {value}
    </span>
  );
}
