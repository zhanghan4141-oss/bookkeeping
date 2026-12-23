import type { CSSProperties } from 'react';

/** 非 owner 角色的权限徽标文案与颜色（与成员管理页 Members.tsx 的色值保持一致） */
export const ROLE_BADGE: Record<string, { label: string; color: string }> = {
  editor: { label: '可编辑', color: '#52c41a' },
  viewer: { label: '只读', color: '#999' },
};

export const roleBadgeStyle = (color: string): CSSProperties => ({
  fontSize: 11,
  color,
  border: `1px solid ${color}`,
  borderRadius: 4,
  padding: '0 3px',
  lineHeight: '16px',
  flexShrink: 0,
});
