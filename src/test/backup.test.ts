import { describe, expect, it } from 'vitest';
import { backupPayload, describeBackup } from '../platform/backupService';
import { createSeedSnapshot } from '../data/seed';
import { normalizeSnapshot } from '../data/repository';

describe('自动备份', () => {
  it('试用版墨稿迁移到松林，保留其他设置', () => {
    const old = JSON.parse('{"settings":{"motif":"ink","themeMode":"dark"}}');
    expect(normalizeSnapshot(old).settings).toMatchObject({ motif: 'forest', themeMode: 'dark' });
    expect(normalizeSnapshot(normalizeSnapshot(old)).settings.motif).toBe('forest');
  });
  it('文件名翻译成给人看的说明', () => {
    expect(describeBackup('daily-2026-11-27.json')).toEqual({ kind: '每日自动', when: '11-27' });
    expect(describeBackup('before-clear-2026-11-27-143005.json')).toEqual({ kind: '清空数据前', when: '11-27 14:30' });
    expect(describeBackup('before-import-2026-11-27-090000.json').kind).toBe('恢复备份前');
    expect(describeBackup('before-materials-2026-12-06-100035-123.json')).toEqual({ kind: '迁移交付材料前', when: '12-06 10:00' });
    expect(describeBackup('manual-2026-12-05-113025-93e70ad1-87bc-42dd-948f-969672db1000.json')).toEqual({
      kind: '手动备份', when: '2026-12-05 11:30:25',
    });
  });

  it('备份内容可以原样导回（与「导出备份」同格式）', () => {
    const seed = createSeedSnapshot();
    const restored = normalizeSnapshot(JSON.parse(backupPayload(seed)));
    expect(restored.projects).toEqual(seed.projects);
    expect(restored.notes.map((n) => n.refs)).toEqual(seed.notes.map((n) => n.refs));
    expect(restored.settings.motif).toBe(seed.settings.motif);
  });
});
