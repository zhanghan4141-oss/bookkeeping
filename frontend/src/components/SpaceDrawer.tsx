import { useContext, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, Popup, Toast } from 'antd-mobile';
import { confirm } from '../lib/confirm';
import { TabActiveContext } from './KeepAlive';
import SpaceLedgerPopup from './SpaceLedgerPopup';
import InlineEditName from './InlineEditName';
import { spaceApi } from '../api/space';
import type { Ledger, UserSpace } from '../types';
import { usePopupBack } from '../hooks/usePopupBack';
import { SHARED_SPACE_ID } from '../lib/space';

interface SpaceDrawerProps {
  open: boolean;
  onClose: () => void;
  spaces: UserSpace[];
  /** 默认空间账本数（我拥有但未归类） */
  defaultCount: number;
  /** 共享空间账本数（非本人所有且未归类） */
  sharedCount: number;
  currentSpaceId: string | null;
  onSelect: (id: string | null) => void;
  ledgers: Ledger[];
  /** 手势跟手进度 0~1（手指拖动时实时传入，松手后置 null 走 open 布尔动画）；null=未拖动 */
  drag?: number | null;
}

/**
 * 账本页左侧空间抽屉（antd-mobile 无 Drawer，自定义 fixed 左滑面板）。
 * - 恒挂载，transform translateX 切换，关闭态完全出屏且不可点击
 * - 未盖底部 TabBar（zIndex 90 < 100）；右侧半透明遮罩点击关闭
 * - 支持 drag 进度：从账本页左滑手势跟手滑入（drag 非 null 时禁用 transition 直接跟随）
 */
export default function SpaceDrawer({
  open,
  onClose,
  spaces,
  defaultCount,
  sharedCount,
  currentSpaceId,
  onSelect,
  ledgers,
  drag = null,
}: SpaceDrawerProps) {
  const queryClient = useQueryClient();
  const isActive = useContext(TabActiveContext);
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState('');
  const [editing, setEditing] = useState<UserSpace | null>(null);
  const [editName, setEditName] = useState('');
  const [showLedgerGroup, setShowLedgerGroup] = useState(false);
  // 管理模式：标题行「管理/完成」开关，打开后各空间行显示「改名」「删除」
  const [managing, setManaging] = useState(false);
  // 点击 ✏️ 进入编辑的空间 id（行点击是切换空间，编辑由图标触发）
  const [editingSpaceId, setEditingSpaceId] = useState<string | null>(null);

  usePopupBack(open, onClose);
  usePopupBack(showCreate, () => setShowCreate(false));
  usePopupBack(!!editing, () => setEditing(null));

  const safeSpaces = Array.isArray(spaces) ? spaces : [];
  const safeLedgers = Array.isArray(ledgers) ? ledgers : [];
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['ledgers'] });
    queryClient.invalidateQueries({ queryKey: ['spaces'] });
    queryClient.invalidateQueries({ queryKey: ['ledger-summaries'] });
    queryClient.invalidateQueries({ queryKey: ['stats', 'overview'] });
  };

  const handleCreate = async () => {
    if (!createName.trim()) {
      Toast.show({ content: '请输入空间名称' });
      return;
    }
    try {
      await spaceApi.create({ name: createName.trim() });
      Toast.show({ content: '已创建空间' });
      setShowCreate(false);
      setCreateName('');
      refresh();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '创建失败' });
    }
  };

  const handleUpdate = async () => {
    if (!editing) return;
    if (!editName.trim()) {
      Toast.show({ content: '请输入空间名称' });
      return;
    }
    try {
      await spaceApi.update(editing.id, { name: editName.trim() });
      Toast.show({ content: '已保存' });
      setEditing(null);
      refresh();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '保存失败' });
    }
  };

  const handleDelete = async (sp: UserSpace) => {
    const ok = await new Promise((resolve) => {
      confirm({
        content: `删除空间「${sp.name}」？该空间的 ${sp.ledgerCount ?? 0} 个账本将回到默认空间，空间删除无法恢复。`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
    if (!ok) return;
    try {
      await spaceApi.remove(sp.id);
      Toast.show({ content: '已删除空间' });
      refresh();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '删除失败' });
    }
  };

  const top = 'calc(env(safe-area-inset-top) + 45px)';
  const height =
    'calc(100vh - env(safe-area-inset-top) - 45px - 70px - env(safe-area-inset-bottom))';
  // 宽屏时把抽屉对齐到内容列（520px 居中）的左缘，而不是浏览器窗口最左
  const contentLeft = 'max(0px, calc((100vw - 520px) / 2))';
  // 抽屉宽度 280px 固定；跟手拖动时直接按 px 定位（关闭位 = -(280 + 左缘), 打开位 = 0）
  const contentLeftPx = Math.max(0, (window.innerWidth - 520) / 2);
  const dragging = drag !== null;
  const drawerTx = dragging
    ? `${-(280 + contentLeftPx) * (1 - drag)}px`
    : open
      ? 'translateX(0)'
      : `translateX(calc(-100% - ${contentLeft}))`;

  return (
    <>
      <div
        style={{
          position: 'fixed',
          left: contentLeft,
          top,
          height,
          width: 280,
          zIndex: 90,
          transform: drawerTx,
          transition: dragging ? 'none' : 'transform .28s ease',
          pointerEvents: open || dragging ? 'auto' : 'none',
          background: 'var(--card)',
          borderRadius: '0 12px 12px 0',
          boxShadow: open || (drag !== null && drag > 0) ? '0 4px 16px rgba(0,0,0,.15)' : 'none',
          overflowY: 'auto',
        }}
      >
        <div style={{ padding: 16 }}>
          <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
          }}
        >
          <span style={{ fontWeight: 700, fontSize: 16 }}>空间</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button size="mini" fill="outline" onClick={() => setShowLedgerGroup(true)}>
              账本
            </Button>
            <Button
              size="mini"
              fill={managing ? 'solid' : 'outline'}
              color="primary"
              onClick={() => setManaging((v) => !v)}
            >
              {managing ? '完成' : '管理'}
            </Button>
            <Button size="mini" color="success" onClick={() => setShowCreate(true)}>
              新建
            </Button>
          </div>
        </div>

          {/* 默认空间（固定首位） */}
          <div
            onClick={() => onSelect(null)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 10,
              background: currentSpaceId === null ? 'var(--primary-weak)' : 'var(--fill)',
              cursor: 'pointer',
              marginBottom: 8,
            }}
          >
            <span style={{ fontSize: 18 }}>📂</span>
            <span style={{ fontWeight: 600 }}>默认空间</span>
            <span className="text-secondary" style={{ fontSize: 12 }}>{defaultCount}</span>
          </div>

          {/* 共享空间（固定第二位） */}
          <div
            onClick={() => onSelect(SHARED_SPACE_ID)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 10,
              background: currentSpaceId === SHARED_SPACE_ID ? 'var(--primary-weak)' : 'var(--fill)',
              cursor: 'pointer',
              marginBottom: 8,
            }}
          >
            <span style={{ fontSize: 18 }}>👥</span>
            <span style={{ fontWeight: 600 }}>共享空间</span>
            <span className="text-secondary" style={{ fontSize: 12 }}>{sharedCount}</span>
          </div>

          {/* 我的空间 */}
          {safeSpaces.map((sp) => (
            <div
              key={sp.id}
              onClick={() => onSelect(sp.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 10,
                background: currentSpaceId === sp.id ? 'var(--primary-weak)' : 'var(--fill)',
                cursor: 'pointer',
                marginBottom: 8,
              }}
            >
              <span style={{ fontSize: 18 }}>{sp.icon || '🗂️'}</span>
              <InlineEditName
                value={sp.name}
                className="truncate"
                style={{ fontWeight: 600, flex: 1, minWidth: 0 }}
                emptyToast="请输入空间名称"
                clickToEdit={false}
                startEditing={editingSpaceId === sp.id}
                onEditEnd={() => setEditingSpaceId(null)}
                onSave={async (name) => {
                  await spaceApi.update(sp.id, { name });
                  Toast.show({ content: '已保存' });
                  refresh();
                }}
              />
              {/* 编辑小图标：点击进入名称编辑（行点击仍是切换空间） */}
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingSpaceId(sp.id);
                }}
                style={{
                  fontSize: 13,
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  flexShrink: 0,
                  padding: '0 2px',
                }}
                title="修改名称"
              >
                ✏️
              </span>
              <span className="text-secondary" style={{ fontSize: 12, flexShrink: 0 }}>
                {sp.ledgerCount ?? 0}
              </span>
              {managing && (
                <Button
                  size="mini"
                  fill="outline"
                  color="danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDelete(sp);
                  }}
                >
                  删除
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 右侧遮罩（点击关闭；拖动进程中也显示，手指放走过阈值时点击关闭） */}
      {(open || (drag !== null && drag > 0)) && (
        <div
          onClick={onClose}
          style={{
            position: 'fixed',
            left: `calc(${contentLeft} + 280px)`,
            right: 0,
            top,
            height,
            zIndex: 89,
            background: `rgba(0,0,0,${0.25 * (open ? 1 : Math.min(drag ?? 0, 1))})`,
          }}
        />
      )}

      {/* 新建空间 */}
      <Popup
        visible={showCreate}
        onMaskClick={() => setShowCreate(false)}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>新建空间</h3>
          <Input
            placeholder="如：生活 / 工作 / 父母"
            value={createName}
            onChange={setCreateName}
            clearable
            onlyShowClearWhenFocus={false}
            style={{ marginBottom: 16 }}
          />
          <Button block color="primary" onClick={handleCreate}>创建</Button>
        </div>
      </Popup>

      {/* 改名空间 */}
      <Popup
        visible={!!editing}
        onMaskClick={() => setEditing(null)}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>改名空间</h3>
          <Input
            placeholder="空间名称"
            value={editName}
            onChange={setEditName}
            clearable
            onlyShowClearWhenFocus={false}
            style={{ marginBottom: 16 }}
          />
          <Button block color="primary" onClick={handleUpdate}>保存</Button>
        </div>
      </Popup>

      {/* 账本分组管理 */}
      <SpaceLedgerPopup
        open={showLedgerGroup}
        onClose={() => setShowLedgerGroup(false)}
        ledgers={safeLedgers}
        spaces={spaces}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
      />
    </>
  );
}