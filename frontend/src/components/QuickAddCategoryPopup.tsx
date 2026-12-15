import { useContext, useState } from 'react';
import { Button, Input, Popup, Toast } from 'antd-mobile';
import { useQueryClient } from '@tanstack/react-query';
import { categoryApi } from '../api/category';
import { invalidateFinancialData } from '../lib/invalidate';
import { TabActiveContext } from './KeepAlive';
import type { Category } from '../types';

type Props = {
  visible: boolean;
  ledgerId: string;
  type: 'expense' | 'income';
  onClose: () => void;
  onCreated: (category: Category) => void;
  /** 记账弹窗（TabBar 抬起菜单栏）内使用时置 true，面板贴合菜单栏上端，避免被菜单遮挡 */
  alignToTabBar?: boolean;
};

/** 类别选择处「+」打开的快速新增：类型由上下文固定，只填名称 */
export default function QuickAddCategoryPopup({ visible, ledgerId, type, onClose, onCreated, alignToTabBar }: Props) {
  const queryClient = useQueryClient();
  const isActive = useContext(TabActiveContext);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  // 面板下沿：记账弹窗内贴合菜单栏上端，普通弹窗内保持默认（贴屏幕底部）
  const sheetBottom = alignToTabBar ? { bottom: 'calc(50px + env(safe-area-inset-bottom))' } : undefined;

  const submit = async () => {
    const n = name.trim();
    if (!n) {
      Toast.show({ content: '请输入名称' });
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const res = await categoryApi.create(ledgerId, { name: n, type });
      const created = res.data as Category;
      Toast.show({ content: '已添加' });
      queryClient.invalidateQueries({ queryKey: ['categories', ledgerId] });
      invalidateFinancialData(queryClient);
      setName('');
      onCreated(created);
      onClose();
    } catch (e: any) {
      Toast.show({ content: e?.response?.data?.message ?? '添加失败' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popup
      visible={visible}
      onMaskClick={onClose}
      getContainer={() => document.body}
      disableBodyScroll={isActive}
      bodyStyle={{ borderTopLeftRadius: 12, borderTopRightRadius: 12, ...sheetBottom }}
    >
      <div style={{ padding: 20 }}>
        <div style={{ textAlign: 'center', fontWeight: 600, fontSize: 16, marginBottom: 16 }}>
          新增{type === 'income' ? '收入' : '支出'}类别
        </div>
        <Input placeholder="如：餐饮" value={name} onChange={setName} clearable onlyShowClearWhenFocus={false} />
        <Button block color="primary" size="large" loading={busy} onClick={submit} style={{ marginTop: 16 }}>
          添加
        </Button>
      </div>
    </Popup>
  );
}
