import type { CaptureFields, Project, TaskPriority } from './types';
import { parseDateInput, shiftIso } from '../utils/date';

const priorities: Record<string, TaskPriority> = { 高: 'high', 中: 'medium', 低: 'low' };

// 只读标题末尾以空白隔开的完整标记。冲突时整句照录，不选择其中一个。
export function parseQuickCapture(raw: string, projects: Project[], today: string) {
  const original = raw.trim();
  const fields: CaptureFields = { original, scheduledDate: today };
  let end = original.length;
  let project: Project | undefined;
  let date: string | undefined;
  let priority: string | undefined;
  for (const { 0: word, index } of Array.from(original.matchAll(/\S+/g)).reverse()) {
    const token = word.normalize('NFKC');
    const duration = /^(\d{1,3})(m|分钟|h|小时)$/i.exec(token);
    if (/^[@＠].+/.test(word)) {
      if (project) return null;
      const matches = projects.filter(p => p.title === word.slice(1));
      if (matches.length !== 1 || matches[0].status === 'done') return null;
      project = matches[0];
      fields.projectId = project.id;
    } else if (/^!([高中低])$/.test(token)) {
      if (priority) return null;
      priority = token[1];
      fields.priority = priorities[priority];
    } else if (duration) {
      const minutes = Number(duration[1]) * (/^(h|小时)$/i.test(duration[2]) ? 60 : 1);
      if (fields.estimatedMinutes || minutes < 5 || minutes > 480) return null;
      fields.estimatedMinutes = minutes;
    } else if (/^(今天|明天|后天|[1-9]\d{3}[-/]\d{1,2}[-/]\d{1,2})$/.test(token)) {
      if (date) return null;
      const parsed = token === '后天' ? { value: shiftIso(today, 2) } : parseDateInput(token, today);
      if ('error' in parsed) return null;
      date = parsed.value;
      fields.scheduledDate = date;
    } else break;
    end = index;
  }
  if (!end || end === original.length) return null;
  const title = original.slice(0, end).trimEnd();
  const summary = [
    date ? '排期 ' + date : '排期今天',
    fields.estimatedMinutes && fields.estimatedMinutes + ' 分钟', priority && priority + '优先级',
  ].filter(Boolean).join(' · ');
  return { title, fields, summary, projectTitle: project?.title };
}
