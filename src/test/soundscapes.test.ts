import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeSnapshot } from '../data/normalize';
import { createSeedSnapshot, DEFAULT_SETTINGS } from '../data/seed';
import { SOUND_TRACKS } from '../domain/types';
import { applyWindowOp } from '../domain/windowOps';
import { useSandglassStore } from '../store/useSandglassStore';
import { AmbientSoundEngine } from '../utils/soundEngine';

describe('专注音景偏好', () => {
  it('八种音景都能从菜单栏打开，静音后备份仍记得上次选择', () => {
    const data = createSeedSnapshot();
    expect(SOUND_TRACKS).toHaveLength(8);
    for (const mode of SOUND_TRACKS) {
      const playing = applyWindowOp(data, { id: 'on', at: 1, kind: 'sound', mode });
      const quiet = applyWindowOp({ ...data, ...playing }, { id: 'off', at: 2, kind: 'sound', mode: 'off' });
      expect(normalizeSnapshot(JSON.parse(JSON.stringify(quiet))).settings)
        .toMatchObject({ soundMode: 'off', preferredSound: mode, soundFollowsTheme: false });
    }
  });

  it('新用户第一次开启前采用松林的推荐，不覆盖旧版偏好和手选声音', async () => {
    const store = useSandglassStore.getState;
    const previous = store();
    try {
      useSandglassStore.setState({ settings: DEFAULT_SETTINGS, persist: async () => {} });
      await store().updateSettings({ motif: 'forest' });
      expect(store().settings).toMatchObject({ soundMode: 'off', preferredSound: 'forest' });
      const legacy = normalizeSnapshot({ settings: { soundMode: 'off', preferredSound: 'deep' } });
      useSandglassStore.setState({ settings: legacy.settings });
      await store().updateSettings({ motif: 'forest' });
      expect(store().settings.preferredSound).toBe('deep');
      expect(normalizeSnapshot(JSON.parse('{"settings":{"soundMode":"old","preferredSound":"old"}}')).settings)
        .toMatchObject({ soundMode: 'off', preferredSound: 'sand' });
    } finally {
      useSandglassStore.setState(previous, true);
    }
  });
});

describe('音频按需播放和回收', () => {
  const sample = { getChannelData: () => new Float32Array([0, 1, 1, 0]), sampleRate: 24000 };
  const decode = vi.fn(async () => sample);
  const stop = vi.fn();
  const decodeMusic = vi.fn(async () => sample);
  const nodes: { start: ReturnType<typeof vi.fn>; onended: (() => void) | null }[] = [];
  const get = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(5) }));
  const finish = () => vi.advanceTimersByTimeAsync(1);
  let engine: AmbientSoundEngine;
  beforeEach(() => {
    vi.useFakeTimers();
    nodes.length = 0;
    engine = new AmbientSoundEngine();
    vi.stubGlobal('fetch', get);
    vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode; });
    vi.stubGlobal('AudioContext', class {
      currentTime = 0;
      createGain() {
        return { context: this, connect() {}, disconnect() {}, gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} } };
      }
      createBufferSource() {
        const node = { start: vi.fn(), stop, connect() {}, disconnect() {}, onended: null };
        nodes.push(node);
        return node;
      }
      decodeAudioData = decodeMusic;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('空闲不读文件，试听长曲不整段解码，八秒后恢复计时的音景，停止会释放循环', async () => {
    engine.unlock();
    expect(get).not.toHaveBeenCalled();
    engine.setMode('rain');
    await finish();
    engine.preview('piano');
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.playing).toBe('piano');
    expect(stop).toHaveBeenCalledOnce();
    expect(decode).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(7800);
    expect(engine.previewing).toBeNull();
    expect(engine.playing).toBe('rain');
    expect(decodeMusic).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(3);
    expect(decode).toHaveBeenCalledTimes(2);
    engine.stop();
    await vi.advanceTimersByTimeAsync(800);
    expect(stop).toHaveBeenCalledTimes(4);
    expect(engine.playing).toBeNull();
  });

  it('长曲只排两段，按采样点衔接到下一轮，停止后不再补位', async () => {
    engine.setMode('ambient');
    await finish();
    expect(nodes).toHaveLength(2);
    for (let i = 0; i < 12; i++) {
      nodes[i].onended?.();
      await finish();
      expect(nodes).toHaveLength(i + 3);
    }
    expect(nodes[12].start).toHaveBeenCalledWith(expect.closeTo(152.03, 5));
    expect(get).toHaveBeenNthCalledWith(13, new URL('sounds/ambient/0.m4a', document.baseURI), expect.anything());
    engine.stop();
    await vi.advanceTimersByTimeAsync(700);
    expect(nodes[12].onended).toBeNull();
    expect(nodes[13].onended).toBeNull();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('慢解码时多次切换只启动最后一项，停止后迟到的结果不能再响', async () => {
    let resolve!: (b: typeof sample) => void;
    decode.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    engine.setMode('sand');
    await finish();
    engine.setMode('deep');
    engine.setMode('night');
    engine.setMode('fire');
    expect(get).toHaveBeenCalledOnce();
    resolve(sample);
    await finish();
    expect(engine.playing).toBe('fire');
    expect(get).toHaveBeenCalledTimes(2);
    decode.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    engine.setMode('forest');
    await finish();
    engine.stop();
    resolve(sample);
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.playing).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('连点时不会叠加第三段，取消试听后按最新计时状态停止', async () => {
    engine.setMode('forest');
    await finish();
    engine.preview('fire');
    await finish();
    engine.preview('night');
    engine.preview('deep');
    expect(decode).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(700);
    expect(engine.playing).toBe('deep');
    expect(decode).toHaveBeenCalledTimes(3);
    engine.stop();
    engine.endPreview();
    await vi.advanceTimersByTimeAsync(1000);
    expect(engine.playing).toBeNull();
    expect(stop).toHaveBeenCalledTimes(3);
  });

  it('试听加载失败保留原有播放，下一次可以重试', async () => {
    engine.setMode('rain');
    await finish();
    engine.onError = vi.fn();
    get.mockRejectedValueOnce(new Error('file missing'));
    engine.preview('ambient');
    await finish();
    expect(engine.onError).toHaveBeenCalledWith('ambient');
    expect(engine.previewing).toBeNull();
    expect(engine.playing).toBe('rain');
    engine.preview('ambient');
    await finish();
    expect(engine.playing).toBe('ambient');
  });
});
