import { CreditCard, Crown, IdCard, Receipt, Repeat, ShieldCheck, Tag, type LucideIcon } from 'lucide-react';
import type { DueCategory } from '../../domain/types';

export const DUE_COLOR: Record<DueCategory, string> = {
  member: 'var(--proj-1)', subscription: 'var(--proj-3)', loan: 'var(--proj-5)', bill: 'var(--proj-2)',
  insurance: 'var(--proj-4)', document: 'var(--proj-6)', other: 'var(--ink-muted)',
};

/** 到期事项每个类别的图标（F8）：到期页、首页、菜单栏共用 */
export const DUE_ICON: Record<DueCategory, LucideIcon> = {
  member: Crown,
  subscription: Repeat,
  loan: CreditCard,
  bill: Receipt,
  insurance: ShieldCheck,
  document: IdCard,
  other: Tag,
};
