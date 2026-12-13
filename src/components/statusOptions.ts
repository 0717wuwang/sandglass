import { createElement } from 'react';
import { StatusMark } from './StatusMark';
import {
  DELIVERABLE_STATUS_LABEL,
  PROJECT_STATUS_LABEL,
  type DeliverableStatus,
  type ProjectStatus,
  type TaskBoardStatus,
} from '../domain/types';
import type { SelectOption } from './Select';

const progress = { bg: 'color-mix(in srgb, var(--progress) 9%, var(--bg-surface))', fg: 'var(--progress)' };

export const DELIVERABLE_TONE: Record<DeliverableStatus, { bg: string; fg: string }> = {
  not_started: { bg: 'var(--badge-bg)', fg: 'var(--ink-muted)' },
  in_progress: progress,
  review: { bg: 'var(--warning-soft)', fg: 'var(--warning)' },
  delivered: { bg: 'var(--success-soft)', fg: 'var(--success)' },
  rework: { bg: 'var(--danger-soft)', fg: 'var(--danger)' },
};

export const DELIVERABLE_OPTIONS: SelectOption<DeliverableStatus>[] = (
  Object.keys(DELIVERABLE_STATUS_LABEL) as DeliverableStatus[]
).map((s) => ({ value: s, label: DELIVERABLE_STATUS_LABEL[s], icon: createElement(StatusMark, { status: s, size: 12 }), tone: DELIVERABLE_TONE[s] }));

export const TASK_TONE: Record<TaskBoardStatus, { bg: string; fg: string }> = {
  todo: DELIVERABLE_TONE.not_started,
  doing: progress,
  review: DELIVERABLE_TONE.review,
  done: DELIVERABLE_TONE.delivered,
};

export const PROJECT_STATUS_TONE: Record<ProjectStatus, { bg: string; fg: string }> = {
  planned: { bg: 'var(--badge-bg)', fg: 'var(--ink-secondary)' },
  active: progress,
  blocked: { bg: 'var(--danger-soft)', fg: 'var(--danger)' },
  done: { bg: 'var(--success-soft)', fg: 'var(--success)' },
};

export const PROJECT_STATUS_ORDER: ProjectStatus[] = ['planned', 'active', 'blocked', 'done'];

export const PROJECT_STATUS_OPTIONS: SelectOption<ProjectStatus>[] = PROJECT_STATUS_ORDER.map((s) => ({
  value: s,
  label: PROJECT_STATUS_LABEL[s],
  icon: createElement(StatusMark, { status: s }),
  tone: PROJECT_STATUS_TONE[s],
}));
