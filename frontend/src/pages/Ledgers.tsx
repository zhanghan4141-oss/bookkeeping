import { Fragment, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, CenterPopup, Form, Input, List, NavBar, PullToRefresh, Toast } from 'antd-mobile';
import ChoiceButtons from '../components/ChoiceButtons';
import { AddCircleOutline } from 'antd-mobile-icons';
import { ledgerApi } from '../api/ledger';
import { statApi } from '../api/misc';
import { invalidateFinancialData } from '../lib/invalidate';
import { useLedgerSelectionStore } from '../stores/ledgerSelection';
import { useHomeLedgerSelection } from '../stores/homeLedgerSelection';
import { useLedgerPeriodStore } from '../stores/ledgerPeriod';
import { useSpaceSelection } from '../stores/spaceSelection';
import { TabActiveContext } from '../components/KeepAlive';
import SpaceDrawer from '../components/SpaceDrawer';
import { spaceApi } from '../api/space';
import type { Ledger, LedgerSummary, StatOverview, UserSpace } from '../types';
import { formatMoney } from '../lib/format';
import { SHARED_SPACE_ID, spaceMatches } from '../lib/space';
import { ROLE_BADGE, roleBadgeStyle } from '../lib/role';
import { usePopupBack } from '../hooks/usePopupBack';

const LEDGER_TYPE_ICON: Record<string, string> = {
  daily: '📒',
  loan: '💰',
  custom: '📁',
};

const OVERVIEW_BUCKETS = [
  { key: 'day', label: '当日' },
  { key: 'month', label: '当月' },
  { key: 'year', label: '当年' },
  { key: 'all', label: '所有' },
] as const;

export default function Ledgers() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pageRef = useRef<HTMLDivElement>(null);
  const isActive = useContext(TabActiveContext);
  const [showCreate, setShowCreate] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 左滑手势：跟手进度 0~1（不放则 null，抽屉用 open 布尔动画收尾）
  const [drawerDrag, setDrawerDrag] = useState<number | null>(null);
  // 手势起点（手指落下时的 x / y），区分横向拖动与纵向滚动的起点
  const gestureStart = useRef<{ x: number; y: number } | null>(null);
  const [createForm] = Form.useForm();

  /**
   * 账本页任意位置左滑（手指向右拖动）→ 空间抽屉跟手滑出。
   * - 只响应明显横向位移（|dx|>|dy|）且从宽度≥120px 的水平拖动，避免误触下拉刷新/列表点击
   * - 拖动过程中实时更新抽屉 drag 进度；手指放开后，超过 35% 判定打开，否则收起
   */
  const drawerWidth = 280;
  const handleGestureStart = (x: number, y: number) => {
    if (drawerOpen) return;
    gestureStart.current = { x, y };
  };
  const handleGestureMove = (e: { preventDefault(): void }, x: number, y: number) => {
    const start = gestureStart.current;
    if (!start) return;
    // 横向主导且位移足够大才开始跟手（与纵向滚动区分）
    const dx = x - start.x;
    const dy = y - start.y;
    if (Math.abs(dx) < 12 || Math.abs(dx) <= Math.abs(dy)) {
      if (drawerDrag !== null) setDrawerDrag(null);
      return;
    }
    // 横向拖动中阻止默认动作（避免浏览器把触摸当滚动/选中文本产生误触）
    e.preventDefault();
    const progress = Math.min(1, Math.max(0, dx / drawerWidth));
    setDrawerDrag(progress > 0.015 ? progress : null);
  };
  const handleGestureEnd = () => {
    const started = gestureStart.current;
    gestureStart.current = null;
    if (!started) return;
    if (drawerDrag !== null) {
      // 放开时按进度判定开/关；然后置 null 让抽屉 CSS transition 动画到位
      const shouldOpen = drawerDrag >= 0.35;
      setDrawerOpen(shouldOpen);
      setDrawerDrag(null);
    }
  };
  const handleGestureCancel = () => {
    gestureStart.current = null;
    setDrawerDrag(null);
  };
  const period = useLedgerPeriodStore((s) => s.period);
  const setPeriod = useLedgerPeriodStore((s) => s.setPeriod);
  const selectOne = useLedgerSelectionStore((s) => s.selectOne);
  const currentBySpace = useLedgerSelectionStore((s) => s.currentBySpace);
  const setCurrentForSpace = useLedgerSelectionStore((s) => s.setCurrentForSpace);

  usePopupBack(showCreate, () => setShowCreate(false));

  const { data: ledgers = [], isFetched: ledgersFetched } = useQuery({
    queryKey: ['ledgers'],
    queryFn: async () => (await ledgerApi.list()).data as Ledger[],
  });

  const { data: summaries = [] } = useQuery({
    queryKey: ['ledger-summaries', period],
    queryFn: async () => (await statApi.ledgerSummaries(period)).data as LedgerSummary[],
  });

  const safeLedgers = Array.isArray(ledgers) ? ledgers : [];
  const safeSummaries = Array.isArray(summaries) ? summaries : [];
  const summaryMap = useMemo(() => {
    const m = new Map<string, LedgerSummary>();
    safeSummaries.forEach((s) => m.set(s.ledgerId, s));
    return m;
  }, [safeSummaries]);

  // 顶部矩阵：当日/当月/当年/所有 四维度的所有账本合计
  const statsDeselectedIds = useHomeLedgerSelection((s) => s.deselectedIds);
  const toggleStatsCheck = useHomeLedgerSelection((s) => s.toggle);

  // ===== 空间分组（个人私有；默认空间 = 共享账本 + 我拥有但未归类）=====
  const selectedSpaceId = useSpaceSelection((s) => s.selectedSpaceId);
  const setSpace = useSpaceSelection((s) => s.setSpace);

  const { data: spaces = [], isFetched: spacesFetched } = useQuery({
    queryKey: ['spaces'],
    queryFn: async () => (await spaceApi.list()).data as UserSpace[],
  });
  const safeSpaces = Array.isArray(spaces) ? spaces : [];

  // persist 兜底：选中的空间已被删除 → 归默认空间（只做一次）；共享空间哨兵不参与校验
  const spaceIdSet = useMemo(() => new Set(safeSpaces.map((s) => s.id)), [safeSpaces]);
  const effSpaceId =
    selectedSpaceId === SHARED_SPACE_ID
      ? SHARED_SPACE_ID
      : selectedSpaceId && spaceIdSet.has(selectedSpaceId)
        ? selectedSpaceId
        : null;
  useEffect(() => {
    if (
      selectedSpaceId &&
      selectedSpaceId !== SHARED_SPACE_ID &&
      safeSpaces.length > 0 &&
      !spaceIdSet.has(selectedSpaceId)
    ) {
      setSpace(null);
    }
  }, [selectedSpaceId, safeSpaces, spaceIdSet]);

  // 打开新建账本弹窗时，把「空间」同步为当前选中空间（initialValues 只在首次挂载生效，切换空间后不会自动更新）
  useEffect(() => {
    if (!showCreate) return;
    createForm.setFieldsValue({ spaceId: effSpaceId && effSpaceId !== SHARED_SPACE_ID ? [effSpaceId] : [''] });
  }, [showCreate, effSpaceId, createForm]);

  const filteredLedgers = safeLedgers.filter((l) => spaceMatches(l, effSpaceId));
  // 当前空间里的「当前账本」：优先该空间记住的，否则默认第一个（空间必选，永远有一个当前）
  const spaceKey = effSpaceId ?? 'default';
  const currentLedgerId = useMemo(() => {
    const remembered = currentBySpace[spaceKey];
    if (remembered && filteredLedgers.some((l) => l.id === remembered)) return remembered;
    return filteredLedgers[0]?.id ?? null;
  }, [currentBySpace, spaceKey, filteredLedgers]);
  const defaultCount = safeLedgers.filter((l) => spaceMatches(l, null)).length;
  const sharedCount = safeLedgers.filter((l) => spaceMatches(l, SHARED_SPACE_ID)).length;
  const currentSpace = safeSpaces.find((s) => s.id === effSpaceId);
  const currentSpaceName =
    effSpaceId === SHARED_SPACE_ID
      ? '共享空间'
      : effSpaceId
        ? currentSpace?.name ?? '默认空间'
        : '默认空间';
  const currentSpaceIcon =
    effSpaceId === SHARED_SPACE_ID
      ? '👥'
      : effSpaceId
        ? currentSpace?.icon ?? '🗂️'
        : '📂';

  // 统计排除项：当前空间之外的账本 ∪ 手动取消勾选的账本（统计只看当前空间 ∩ 勾选）
  const inSpaceIds = new Set(filteredLedgers.map((l) => l.id));
  const excludeIds = safeLedgers
    .filter((l) => !inSpaceIds.has(l.id) || statsDeselectedIds.includes(l.id))
    .map((l) => l.id);
  const excludeKey = excludeIds.join(',');
  const { data: overview } = useQuery({
    // queryKey 纳入实际排除项：ledgers 加载前后 / 切换空间 / 勾选变化时，排除项变化必须触发重新请求，
    // 否则会缓存「账本未加载时统计全部」的旧结果，导致空分组下数字不为 0
    queryKey: ['stats', 'overview', effSpaceId ?? 'default', excludeKey],
    queryFn: async () => (await statApi.overview(excludeIds)).data as StatOverview,
    // 等账本列表加载完再请求，避免用空的排除项误统计全部账本
    enabled: ledgersFetched && spacesFetched && safeLedgers.length > 0,
  });

  // 当前账本排最上方
  const sortedLedgers = useMemo(() => {
    return [...filteredLedgers].sort((a, b) => {
      const aSel = a.id === currentLedgerId ? 1 : 0;
      const bSel = b.id === currentLedgerId ? 1 : 0;
      return bSel - aSel;
    });
  }, [filteredLedgers, currentLedgerId]);

  const handleCreate = async (values: { name: string; type: string | string[]; spaceId?: string | string[] }) => {
    try {
      const type = Array.isArray(values.type) ? values.type[0] : values.type;
      const spaceId = values.spaceId
        ? (Array.isArray(values.spaceId) ? values.spaceId[0] : values.spaceId) || undefined
        : undefined;
      await ledgerApi.create({
        name: values.name,
        type,
        spaceId,
      });
      Toast.show({ content: '创建成功' });
      setShowCreate(false);
      createForm.resetFields();
      // 失效账本列表与空间（抽屉计数/归属）缓存，立即显示新建账本
      queryClient.invalidateQueries({ queryKey: ['ledgers'] });
      queryClient.invalidateQueries({ queryKey: ['spaces'] });
      invalidateFinancialData(queryClient);
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '创建失败' });
    }
  };

  const handleOpenLedger = (l: Ledger) => {
    selectOne(l.id);
    setCurrentForSpace(spaceKey, l.id);
    navigate(`/ledgers/${l.id}`);
  };

  return (
    <div className="page" ref={pageRef}
      onPointerDown={(e) => handleGestureStart(e.clientX, e.clientY)}
      onPointerMove={(e) => handleGestureMove(e, e.clientX, e.clientY)}
      onPointerUp={() => handleGestureEnd()}
      onPointerCancel={() => handleGestureCancel()}
    >
      <NavBar
        back={null}
        className="nav-no-title"
        style={{ background: 'var(--card)' }}
        left={
          <div
            onClick={() => setDrawerOpen((v) => !v)}
            style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <span style={{ fontSize: 16 }}>{currentSpaceIcon}</span>
            <span className="truncate" style={{ fontSize: 14, fontWeight: 600, flex: 1, minWidth: 0 }}>{currentSpaceName}</span>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>▾</span>
          </div>
        }
        right={
          <Button
            size="mini"
            color="primary"
            fill="outline"
            onClick={() => setShowCreate(true)}
          >
            <AddCircleOutline /> 新建账本
          </Button>
        }
      >
      </NavBar>

      {/* 下拉刷新：账本列表 + 汇总统计 */}
      <PullToRefresh
        onRefresh={async () => {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['ledgers'] }),
            queryClient.invalidateQueries({ queryKey: ['spaces'] }),
            queryClient.invalidateQueries({ queryKey: ['ledger-summaries'] }),
            queryClient.invalidateQueries({ queryKey: ['stats'] }),
          ]);
        }}
      >
      <div style={{ padding: '16px' }}>
        <div
          style={{
            background: 'var(--card)',
            borderRadius: 12,
            padding: '16px 20px',
            marginBottom: 16,
          }}
        >
          <div className="hide-scrollbar">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '36px repeat(3, auto)',
                alignItems: 'center',
                rowGap: 8,
                columnGap: 4,
                minWidth: 300,
              }}
            >
              {/* 表头：收 / 支 / 余 */}
              <div />
              <div className="text-secondary" style={{ fontSize: 12, textAlign: 'center' }}>收</div>
              <div className="text-secondary" style={{ fontSize: 12, textAlign: 'center' }}>支</div>
              <div className="text-secondary" style={{ fontSize: 12, textAlign: 'center' }}>余</div>

              {/* 行：当日 / 当月 / 当年 / 所有 */}
              {OVERVIEW_BUCKETS.map((b) => {
                const s = overview?.[b.key];
                return (
                  <Fragment key={b.key}>
                    <div className="text-secondary" style={{ fontSize: 12 }}>{b.label}</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--income)', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      ¥{formatMoney(s?.income ?? 0)}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--expense)', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      ¥{formatMoney(s?.expense ?? 0)}
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--primary)', textAlign: 'center', whiteSpace: 'nowrap' }}>
                      ¥{formatMoney(s?.surplus ?? 0)}
                    </div>
                  </Fragment>
                );
              })}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          {OVERVIEW_BUCKETS.map((t) => (
            <div
              key={t.key}
              onClick={() => setPeriod(t.key)}
              style={{
                flex: 1,
                textAlign: 'center',
                padding: '6px 0',
                borderRadius: 6,
                fontSize: 13,
                background: period === t.key ? 'var(--primary)' : 'var(--fill)',
                color: period === t.key ? '#fff' : 'var(--text-secondary)',
              }}
            >
              {t.label}
            </div>
          ))}
        </div>

        {sortedLedgers.length > 0 && (
          <List style={{ borderRadius: 12, overflow: 'hidden' }}>
            {sortedLedgers.map((l) => {
            const isSelected = l.id === currentLedgerId;
            const s = summaryMap.get(l.id);
            return (
              <List.Item
                key={l.id}
                prefix={
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={!statsDeselectedIds.includes(l.id)}
                      readOnly
                      style={{ width: 20, height: 20, pointerEvents: 'none' }}
                    />
                    <span style={{ fontSize: 28 }}>
                      {l.icon || LEDGER_TYPE_ICON[l.type] || '📒'}
                    </span>
                  </div>
                }
                description={
                  <div>
                    <div className="text-secondary" style={{ fontSize: 12 }}>
                      {l.type === 'loan' ? '贷款账本' : l.type === 'daily' ? '日常账本' : l.type === 'business' ? '经营账本' : '自定义'} · {l.currency}
                    </div>
                    <div style={{ fontSize: 12, marginTop: 2 }}>
                      <span style={{ whiteSpace: 'nowrap' }}>
                        收 <span style={{ color: 'var(--income)' }}>¥{formatMoney(s?.income ?? 0)}</span>
                      </span>
                      {'  '}
                      <span style={{ whiteSpace: 'nowrap' }}>
                        支 <span style={{ color: 'var(--expense)' }}>¥{formatMoney(s?.expense ?? 0)}</span>
                      </span>
                      {'  '}
                      <span style={{ whiteSpace: 'nowrap' }}>
                        结余 <span style={{ color: 'var(--primary)' }}>¥{formatMoney(s?.surplus ?? 0)}</span>
                      </span>
                    </div>
                  </div>
                }
                onClick={(e) => {
                  // 左侧 38px 内为勾选热区（整行高、贴左缘、止于图标附近）；
                  // 统一在行自身点击里按坐标判定，不依赖额外覆盖层（避免事件被吞）
                  const rect = e.currentTarget.getBoundingClientRect();
                  const x = e.clientX - rect.left;
                  if (x <= 38) toggleStatsCheck(l.id);
                  else handleOpenLedger(l);
                }}
                style={
                  isSelected
                    ? { background: 'var(--primary-weak)' }
                    : undefined
                }
                extra={isSelected ? <span style={{ color: 'var(--primary)', fontSize: 13 }}>当前</span> : undefined}
              >
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                  {l.role !== 'owner' && (
                    <>
                      <span style={roleBadgeStyle('var(--primary)')}>共享</span>
                      <span style={roleBadgeStyle(ROLE_BADGE[l.role ?? 'viewer']?.color ?? '#999')}>
                        {ROLE_BADGE[l.role ?? 'viewer']?.label ?? '只读'}
                      </span>
                    </>
                  )}
                  <span className="truncate" style={{ minWidth: 0 }}>{l.name}</span>
                  {(l.memberCount ?? 1) > 1 && (
                    <span style={{ fontSize: 12, color: 'var(--text-muted)', flexShrink: 0 }}>
                      👥 {l.memberCount}
                    </span>
                  )}
                </div>
              </List.Item>
            );
          })}
          </List>
        )}
        {sortedLedgers.length === 0 && (
          <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-muted)', fontSize: 14 }}>
            {safeLedgers.length === 0
              ? '暂无账本，点击右上角新建账本开始记账'
              : '该空间暂无账本，可切换空间或新建账本'}
          </div>
        )}
      </div>
      </PullToRefresh>

      <CenterPopup
        visible={showCreate}
        onMaskClick={() => setShowCreate(false)}
        getContainer={() => pageRef.current ?? document.body}
        disableBodyScroll={isActive}
        style={{ '--min-width': '90vw', '--max-width': '90vw' } as CSSProperties}
        bodyStyle={{ borderRadius: 12 }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>新建账本</h3>
          <Form
            form={createForm}
            layout="vertical"
            onFinish={handleCreate}
            initialValues={{ type: ['daily'], spaceId: effSpaceId ? [effSpaceId] : [''] }}
            footer={
              <Button block type="submit" color="primary">
                创建
              </Button>
            }
          >
            <Form.Item name="name" label="账本名称" rules={[{ required: true, message: '请输入名称' }]}>
              <Input placeholder="如：家庭日常" clearable onlyShowClearWhenFocus={false} />
            </Form.Item>
            <Form.Item name="type" label="类型">
              <ChoiceButtons options={[{ label: '日常账本', value: 'daily' }, { label: '贷款账本', value: 'loan' }, { label: '经营账本', value: 'business' }, { label: '自定义', value: 'custom' }]} />
            </Form.Item>
            <Form.Item name="spaceId" label="空间">
              <ChoiceButtons collapsible compact options={[{ label: '默认空间', value: '' }, ...safeSpaces.map((s) => ({ label: s.name, value: s.id }))]} />
            </Form.Item>
          </Form>
        </div>
      </CenterPopup>

      {/* 左侧空间抽屉（支持左滑手势跟手滑入：drag 为跟手进度，null 走 open 布尔动画） */}
      <SpaceDrawer
        open={drawerOpen}
        drag={drawerDrag}
        onClose={() => setDrawerOpen(false)}
        spaces={safeSpaces}
        defaultCount={defaultCount}
        sharedCount={sharedCount}
        currentSpaceId={effSpaceId}
        ledgers={safeLedgers}
        onSelect={(id) => {
          setSpace(id);
          setDrawerOpen(false);
        }}
      />
    </div>
  );
}
