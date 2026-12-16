import { useContext, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Form, Input, List, Popup, Toast } from 'antd-mobile';
import ChoiceButtons from './ChoiceButtons';
import { DeleteOutline } from 'antd-mobile-icons';
import { TabActiveContext } from './KeepAlive';
import { categoryApi } from '../api/category';
import { ledgerApi } from '../api/ledger';
import { invalidateFinancialData } from '../lib/invalidate';
import { usePopupBack } from '../hooks/usePopupBack';
import type { Category, Ledger } from '../types';

type Props = {
  visible: boolean;
  ledgerId: string;
  onClose: () => void;
  /** 记账弹窗（TabBar 抬起菜单栏）内使用时置 true，面板与内部弹窗都贴合菜单栏上端 */
  alignToTabBar?: boolean;
};

/**
 * 分类管理面板（弹窗，非页面导航）：
 * - 按账本管理支出/收入分类。
 * - 系统分类（isBuiltin）不可删、不可改类型，仅可改名。
 * - 自定义分类可增删改（含类型）。
 * 作为弹窗叠加在「类别选择弹窗」之上，关闭后回到原选择弹窗。
 */
export default function CategoryManagerPopup({ visible, ledgerId, onClose, alignToTabBar }: Props) {
  const queryClient = useQueryClient();
  const isActive = useContext(TabActiveContext);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [addForm] = Form.useForm();
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [deleteTarget, setDeleteTarget] = useState('');

  // 面板及内部弹窗统一下沿：记账弹窗内贴合菜单栏上端，普通弹窗内保持默认（贴屏幕底部）
  const sheetBottom = alignToTabBar ? { bottom: 'calc(50px + env(safe-area-inset-bottom))' } : undefined;

  usePopupBack(visible, onClose);
  usePopupBack(!!deleting, () => setDeleting(null));
  usePopupBack(showAdd, () => setShowAdd(false));
  usePopupBack(!!editing, () => setEditing(null));

  const { data: categories = [] } = useQuery({
    queryKey: ['categories', ledgerId],
    queryFn: async () => (await categoryApi.list(ledgerId)).data as Category[],
    enabled: visible && !!ledgerId,
  });

  const { data: ledger } = useQuery({
    queryKey: ['ledger', ledgerId],
    queryFn: async () => (await ledgerApi.get(ledgerId)).data as Ledger,
    enabled: visible && !!ledgerId,
  });
  const isViewer = ledger?.role === 'viewer';

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['categories', ledgerId] });
    invalidateFinancialData(queryClient);
  };

  const handleAdd = async (values: { name: string; type: string | string[]; color?: string }) => {
    try {
      await categoryApi.create(ledgerId, {
        name: values.name,
        type: Array.isArray(values.type) ? values.type[0] : values.type,
        color: values.color,
      });
      Toast.show({ content: '添加成功' });
      setShowAdd(false);
      addForm.resetFields();
      refresh();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '添加失败' });
    }
  };

  const handleUpdate = async (values: { name: string; type: string | string[] }) => {
    if (!editing) return;
    try {
      // 系统分类仅改名（保留 type），自定义分类可改类型
      const payload: Record<string, unknown> = { name: values.name };
      if (!editing.isBuiltin) payload.type = Array.isArray(values.type) ? values.type[0] : values.type;
      await categoryApi.update(editing.id, payload);
      Toast.show({ content: '已保存' });
      setEditing(null);
      refresh();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '保存失败' });
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await categoryApi.remove(deleting.id, deleteTarget || null);
      Toast.show({ content: '已删除' });
      setDeleting(null);
      refresh();
    } catch (e: any) {
      Toast.show({ content: e.response?.data?.message ?? '删除失败' });
    }
  };

  const expense = categories.filter((c) => c.type === 'expense');
  const income = categories.filter((c) => c.type === 'income');

  const renderItem = (c: Category) => (
    <List.Item
      key={c.id}
      prefix={<span style={{ color: c.color || (c.type === 'expense' ? '#ff4d4f' : '#52c41a'), fontSize: 20, marginRight: 8 }}>●</span>}
      extra={
        !isViewer ? (
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <Button size="mini" fill="none" onClick={() => setEditing(c)}>
              编辑
            </Button>
            {!c.isBuiltin && (
              <Button size="mini" fill="none" onClick={() => { setDeleting(c); setDeleteTarget(''); }}>
                <DeleteOutline color="var(--text-muted)" />
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      {c.name}
      {c.isBuiltin && (
        <span className="text-secondary" style={{ fontSize: 12, marginLeft: 6 }}>系统</span>
      )}
      <span className="text-secondary" style={{ fontSize: 12, marginLeft: 6 }}>
        {c._count?.transactions ?? 0} 笔
      </span>
    </List.Item>
  );

  return (
    <Popup
      visible={visible}
      onMaskClick={onClose}
      getContainer={() => document.body}
      disableBodyScroll={isActive}
      bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12, ...sheetBottom }}
    >
      <div style={{ padding: 16, maxHeight: '78vh', overflowY: 'auto' }}>
        <div style={{ textAlign: 'center', fontWeight: 600, fontSize: 16, marginBottom: 16 }}>
          分类管理
          <span className="text-secondary" style={{ fontWeight: 400, fontSize: 12, marginLeft: 8 }}>
            {ledger?.name ?? ''}
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <span style={{ fontWeight: 600 }}>支出分类</span>
          {!isViewer && (
            <Button size="mini" color="primary" fill="outline" onClick={() => setShowAdd(true)}>
              添加
            </Button>
          )}
        </div>
        <List style={{ borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
          {expense.map(renderItem)}
        </List>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <span style={{ fontWeight: 600 }}>收入分类</span>
        </div>
        <List style={{ borderRadius: 12, overflow: 'hidden' }}>
          {income.map(renderItem)}
        </List>
      </div>

      {/* 添加分类弹窗 */}
      <Popup
        visible={showAdd}
        onMaskClick={() => setShowAdd(false)}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12, ...sheetBottom }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>添加分类</h3>
          <Form
            form={addForm}
            layout="vertical"
            onFinish={handleAdd}
            initialValues={{ type: 'expense' }}
            footer={
              <Button block type="submit" color="primary">
                添加
              </Button>
            }
          >
            <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
              <Input placeholder="如：餐饮" clearable onlyShowClearWhenFocus={false} />
            </Form.Item>
            <Form.Item name="type" label="类型">
              <ChoiceButtons
                options={[{ label: '支出', value: 'expense' }, { label: '收入', value: 'income' }]}
              />
            </Form.Item>
          </Form>
        </div>
      </Popup>

      {/* 编辑分类弹窗（系统分类仅改名） */}
      <Popup
        visible={!!editing}
        onMaskClick={() => setEditing(null)}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12, ...sheetBottom }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>编辑分类</h3>
          <Form
            layout="vertical"
            onFinish={handleUpdate}
            key={editing?.id ?? 'none'}
            initialValues={{ name: editing?.name ?? '', type: editing?.type ?? 'expense' }}
            footer={
              <Button block type="submit" color="primary">
                保存
              </Button>
            }
          >
            <Form.Item name="name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
              <Input placeholder="如：餐饮" clearable onlyShowClearWhenFocus={false} />
            </Form.Item>
            {!editing?.isBuiltin && (
              <Form.Item name="type" label="类型">
                <ChoiceButtons
                  options={[{ label: '支出', value: 'expense' }, { label: '收入', value: 'income' }]}
                />
              </Form.Item>
            )}
          </Form>
        </div>
      </Popup>

      {/* 删除分类弹窗（系统分类无删除入口） */}
      <Popup
        visible={!!deleting}
        onMaskClick={() => setDeleting(null)}
        getContainer={() => document.body}
        disableBodyScroll={isActive}
        bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12, ...sheetBottom }}
      >
        <div style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 8 }}>删除类别</h3>
          <div className="text-secondary" style={{ fontSize: 13, marginBottom: 12 }}>
            删除类别「{deleting?.name}」？
            {(deleting?._count?.transactions ?? 0) > 0 && (
              <>该类别下有 <span style={{ color: 'var(--expense)' }}>{deleting?._count?.transactions}</span> 条流水，请选择这些流水的去向：</>
            )}
          </div>
          {(deleting?._count?.transactions ?? 0) > 0 && (
            <ChoiceButtons
              options={[
                { label: '未分类', value: '' },
                ...categories
                  .filter((c) => c.id !== deleting?.id && c.type === deleting?.type)
                  .map((c) => ({ label: c.name, value: c.id })),
              ]}
              value={deleteTarget}
              onChange={(v) => setDeleteTarget(String(v))}
            />
          )}
          <Button block color="danger" onClick={confirmDelete}>确认删除</Button>
        </div>
      </Popup>
    </Popup>
  );
}
