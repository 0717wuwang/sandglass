import { BarChart3, Calendar, CalendarClock, FileText, FolderKanban, FolderTree, ListTodo, Monitor, Settings } from 'lucide-react';
import type { MotifKey, NavView } from '../domain/types';
import { MotifIcon } from './MotifIcon';

/** 侧栏页面图标：主导航和设置里的「侧栏」一节共用；首页图标跟着主题走 */
export function NavIcon({ view, motif, size = 16 }: { view: NavView; motif: MotifKey; size?: number }) {
  switch (view) {
    case 'today':
      return <MotifIcon motif={motif} size={size} />;
    case 'projects':
      return <FolderKanban size={size} />;
    case 'tasks':
      return <ListTodo size={size} />;
    case 'calendar':
      return <Calendar size={size} />;
    case 'telemetry':
      return <BarChart3 size={size} />;
    case 'screen':
      return <Monitor size={size} />;
    case 'notes':
      return <FileText size={size} />;
    case 'files':
      return <FolderTree size={size} />;
    case 'due':
      return <CalendarClock size={size} />;
    case 'settings':
      return <Settings size={size} />;
  }
}
