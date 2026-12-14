import { createContext, useContext, useState } from 'react';
import type { Deliverable } from '../../domain/types';
import type { Material } from '../../domain/deliverables';

// 仅在项目工作台存活。按项目、交付物、交付轮次和绑定位置隔离，不写进快照。
type Picks = Map<string, string>;
export function useDeliveryDrafts() {
  return useState(() => new Map<string, Picks>());
}
export const DeliveryDrafts = createContext<ReturnType<typeof useDeliveryDrafts> | null>(null);

export function useDeliveryDraft(projectId: string, card: Deliverable | undefined) {
  const drafts = useContext(DeliveryDrafts);
  const key = JSON.stringify([projectId, card?.id, card?.records?.length ?? 0]);
  const chosen = card?.status === 'review' ? drafts?.[0].get(key) : undefined;
  const selected = (m: Material) => chosen?.get(m.id) === m.value;
  const ids = (materials: Material[]) => chosen && materials.filter(selected).map(m => m.id);
  function toggle(m: Material) {
    drafts?.[1](previous => {
      const next = new Map(previous.get(key));
      if (next.get(m.id) === m.value) next.delete(m.id);
      else next.set(m.id, m.value);
      return new Map(previous).set(key, next);
    });
  }
  return { selected, ids, toggle, canPick: !!drafts && card?.status === 'review' };
}
