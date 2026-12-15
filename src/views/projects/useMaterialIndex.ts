import { useMemo } from 'react';
import { materialDirectory } from '../../domain/delivery';
import { materialName, materialNameKey, projectMaterials, type Material } from '../../domain/deliverables';
import type { Project } from '../../domain/types';

/** 一次建好 ID 与同名分组。目录只在有冲突的组内逐级比较。 */
export function useMaterialIndex({ localPaths, links }: Project) {
  return useMemo(() => {
    const all = projectMaterials({ localPaths, links });
    const byId = new Map(all.map(m => [m.id, m]));
    const byName = new Map<string, Material[]>();
    const byFile = new Map<string, Material[]>();
    function add(group: Map<string, Material[]>, key: string, m: Material) {
      const list = group.get(key);
      if (list) list.push(m);
      else group.set(key, [m]);
    }
    for (const m of all) {
      if (m.kind === 'link') continue;
      add(byName, materialNameKey(m.name), m);
      add(byFile, materialName(m.kind, m.value), m);
    }
    const directory = (m: Material) => {
      const names = byName.get(materialNameKey(m.name)) ?? [];
      const files = byFile.get(materialName(m.kind, m.value)) ?? [];
      return materialDirectory(m, [...new Set([...names, ...files])]);
    };
    return { byId, directory, repeated: (m: Material) => (byName.get(materialNameKey(m.name))?.length ?? 0) > 1 };
  }, [localPaths, links]);
}
