import { useLayoutEffect } from 'react';
import { useSandglassStore } from '../store/useSandglassStore';

/** 跟随当前页面挂载，仅为未显式指定归属的新建入口提供默认值。 */
export function useTaskDefaults(defaultProjectId: string | null | undefined, defaultMilestoneId?: string | null, defaultScheduledDate: string | null = null) {
  useLayoutEffect(() => {
    if (defaultProjectId === undefined) return;
    const taskDefaults = { defaultProjectId, defaultMilestoneId, defaultScheduledDate };
    useSandglassStore.setState({ taskDefaults });
    return () => {
      if (useSandglassStore.getState().taskDefaults === taskDefaults) useSandglassStore.setState({ taskDefaults: undefined });
    };
  }, [defaultProjectId, defaultMilestoneId, defaultScheduledDate]);
}
