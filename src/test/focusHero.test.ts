import { describe, expect, it, vi } from 'vitest';
import { createEngine, DotCanvas, HERO_PALETTES, type HeroEngine, type SandPalette, type TidePalette } from '../components/hero/engines';
import type { MotifKey } from '../domain/types';

function draw(engine: HeroEngine, motif: MotifKey, time: number, progress: number, running = false, paused = false, reducedMotion = false) {
  const dots: Array<{ i: number; j: number; color: string; scale: number }> = [];
  const element = document.createElement('canvas');
  vi.spyOn(element, 'getContext').mockReturnValue(null);
  const canvas = new DotCanvas(element);
  canvas.N = 80;
  canvas.begin = () => {};
  canvas.end = () => {};
  canvas.dot = (i, j, color, scale = 0.64) => { dots.push({ i, j, color, scale }); };
  engine.draw(canvas, time, { progress, running, paused, reducedMotion, palette: HERO_PALETTES[motif].dark, satellites: [] });
  return dots;
}

describe('专注主视觉', () => {
  const sand = new Set((HERO_PALETTES.sandglass.dark as SandPalette).sand);
  const tide = HERO_PALETTES.tide.dark as TidePalette;
  const water = new Set([...tide.water, tide.foam]);

  it('松林待机时有风，暂停时静止，减少动态效果时只随进度改变', () => {
    const forest = createEngine('forest');
    const frame = (t: number, progress = 0, paused = false, reduce = false) =>
      draw(forest, 'forest', t, progress, false, paused, reduce);
    const first = frame(1);
    const idle = frame(1.1);
    expect(idle).not.toEqual(first);
    expect(frame(2, 0, true)).toEqual(idle);
    const still = frame(3, 0, false, true);
    forest.burst();
    expect(frame(4, 0, false, true)).toEqual(still);
    expect(forest.bursting).toBe(false);
    expect(frame(4, 1, false, true)).not.toEqual(still);
  });

  it('沙粒落地后才增加沙丘，暂停时停住，继续后落地', () => {
    const engine = createEngine('sandglass');
    const restingSand = (dots: ReturnType<typeof draw>) => dots.filter((d) => d.j >= 48 && sand.has(d.color)).length;
    const positions = (dots: ReturnType<typeof draw>) => dots.filter((d) => sand.has(d.color)).map(({ i, j }) => [i, j]);

    const initial = draw(engine, 'sandglass', 1, 0.35, true);
    const released = draw(engine, 'sandglass', 1.033, 0.5, true);
    expect(restingSand(released)).toBe(restingSand(initial));
    const paused = draw(engine, 'sandglass', 1.066, 0.5, false, true);
    expect(positions(draw(engine, 'sandglass', 1.099, 0.5, false, true))).toEqual(positions(paused));

    let landed = paused;
    for (let i = 4; i < 55; i++) landed = draw(engine, 'sandglass', 1 + i / 30, 0.5, true);
    expect(restingSand(landed)).toBeGreaterThan(restingSand(initial));
  });

  it('空轮没有沙丘，满轮的上室没有余沙', () => {
    const engine = createEngine('sandglass');
    expect(draw(engine, 'sandglass', 1, 0).some((d) => d.j >= 40 && sand.has(d.color) && d.scale === 0.7)).toBe(false);
    expect(draw(engine, 'sandglass', 2, 1).some((d) => d.j < 40 && sand.has(d.color))).toBe(false);
  });

  it('待机时有沙粒在动，已有沙丘保持原来的高度', () => {
    const engine = createEngine('sandglass');
    const dotsAt = (time: number) => draw(engine, 'sandglass', time, 0.35);
    const pile = (dots: ReturnType<typeof draw>) => dots.filter((d) => d.j >= 40 && sand.has(d.color) && d.scale === 0.7)
      .map(({ i, j }) => [i, j]);
    const grains = (dots: ReturnType<typeof draw>) => dots.filter((d) => d.j >= 40 && sand.has(d.color) && d.scale < 0.7);
    const first = dotsAt(1);
    const later = dotsAt(2.2);
    expect(pile(first).length).toBeGreaterThan(0);
    expect(pile(later)).toEqual(pile(first));
    expect(grains(first).length).toBeGreaterThan(0);
    expect(grains(later)).not.toEqual(grains(first));
    expect(grains(draw(engine, 'sandglass', 3, 0.35, false, true))).toEqual([]);
    expect(grains(draw(engine, 'sandglass', 4, 0.35, false, false, true))).toEqual([]);
  });

  it('潮汐从空水位开始，填充随本轮进度上涨', () => {
    const engine = createEngine('tide');
    const filled = (progress: number) => draw(engine, 'tide', 1, progress).filter((d) => water.has(d.color) && d.scale >= 0.6).length;
    expect(filled(0)).toBe(0);
    expect(filled(0.75)).toBeGreaterThan(filled(0.25));
  });

  it('没有专注进度时底部仍有波纹，波纹不会抬高水位', () => {
    const engine = createEngine('tide');
    const ripple = (dots: ReturnType<typeof draw>) => dots.filter((d) => water.has(d.color) && d.scale < 0.6);
    const first = ripple(draw(engine, 'tide', 1, 0));
    const later = ripple(draw(engine, 'tide', 2, 0));
    expect(first.length).toBeGreaterThan(0);
    expect(later.map(({ i, j }) => [i, j])).toEqual(first.map(({ i, j }) => [i, j]));
    expect(later).not.toEqual(first);
    expect(ripple(draw(engine, 'tide', 3, 0, false, false, true))).toEqual([]);
  });
});
