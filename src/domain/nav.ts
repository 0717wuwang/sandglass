import type { NavView } from './types';

/** 侧栏自定义（2.7.6 U1）：显示哪些页面、什么顺序。「设置」固定在最下面，不进 order */
export interface NavPrefs {
  order: NavView[];
  hidden: NavView[];
}

export const NAV_LABEL: Record<NavView, string> = {
  today: '首页',
  projects: '项目工作台',
  tasks: '任务',
  calendar: '甘特时间轴',
  telemetry: '复盘',
  screen: '屏幕时间',
  notes: '笔记',
  files: '文件地图',
  due: '到期事项',
  settings: '设置',
};

/** 可排序的页面（默认顺序）；以后新增的页面加在这里末尾，老用户读取时自动补到最后 */
export const NAV_ORDERABLE: NavView[] = ['today', 'projects', 'tasks', 'calendar', 'telemetry', 'screen', 'notes', 'files', 'due'];

/** 首页是启动页，设置隐藏了就回不来：这两个不能隐藏 */
export const canHideNav = (v: NavView) => v !== 'today' && v !== 'settings';

export const DEFAULT_NAV: NavPrefs = { order: [...NAV_ORDERABLE], hidden: [] };

/** 读取时整理：不认识的页面名丢掉、重复去掉，缺的按默认顺序补到末尾；不能隐藏的从 hidden 里去掉 */
export function normalizeNav(raw: unknown): NavPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof NavPrefs, unknown>>;
  const known = new Set<string>(NAV_ORDERABLE);
  const pick = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is NavView => typeof x === 'string' && known.has(x)) : []);
  const order = [...new Set(pick(r.order))];
  if (!order.includes('screen') && order.includes('telemetry')) order.splice(order.indexOf('telemetry') + 1, 0, 'screen');
  if (!order.includes('files') && order.includes('due')) order.splice(order.indexOf('due'), 0, 'files');
  for (const v of NAV_ORDERABLE) if (!order.includes(v)) order.push(v);
  const hidden = [...new Set(pick(r.hidden))].filter(canHideNav);
  return { order, hidden };
}

/** 侧栏实际显示的页面：按顺序去掉隐藏的，「设置」放最后 */
export function visibleNav(prefs: NavPrefs): NavView[] {
  return [...prefs.order.filter((v) => !prefs.hidden.includes(v)), 'settings'];
}
