import type { SoundMode, SoundTrack } from '../domain/types';

// 每首曲子等分成 12 段，相邻两段预混了互补的 100 ms 淡入淡出，末段也与首段衔接。
// 步长用原始采样点计算，不能用包含 AAC 编码器填充的文件时长。
const MUSIC_STRIDE = { piano: 504450 / 44100, ambient: 558600 / 44100 };
type Music = keyof typeof MUSIC_STRIDE;

const SOURCES: Record<Exclude<SoundTrack, Music>, string> = {
  sand: 'stream', rain: 'rain', deep: 'waves', forest: 'forest',
  fire: 'fire', night: 'night',
};
const FADE_IN = 1.2;
const FADE_OUT = 0.6;
const MAX_GAIN = 1.6;

interface Voice {
  mode: SoundTrack;
  gain: GainNode;
  dispose: () => void;
}

/** AAC 解码后首尾可能带编码器补的静音，循环区间要跳过它们，否则每圈会有一下空隙 */
export function audibleRange(data: Float32Array, threshold = 1e-4): [number, number] {
  let start = 0;
  while (start < data.length && Math.abs(data[start]) < threshold) start += 1;
  let end = data.length - 1;
  while (end > start && Math.abs(data[end]) < threshold) end -= 1;
  return [start, end + 1];
}

async function loadBuffer(decoder: BaseAudioContext, file: string, signal: AbortSignal) {
  const response = await fetch(new URL('sounds/' + file + '.m4a', document.baseURI), { signal });
  if (!response.ok) throw new Error(String(response.status));
  const bytes = await response.arrayBuffer();
  if (signal.aborted) return;
  return decoder.decodeAudioData(bytes);
}

/** 只排当前和下一段，按音频时钟衔接。用上一段的结束事件补位，窗口退到后台也不依赖定时器。 */
function playMusic(mode: Music, gain: GainNode, first: AudioBuffer, onError: () => void) {
  const ctx = gain.context;
  const queued = new Set<AudioBufferSourceNode>();
  const controller = new AbortController();
  const { signal } = controller;
  let nextTime = ctx.currentTime + 0.03;
  let index = 1;
  let loading = false;

  function schedule(buffer: AudioBuffer) {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.onended = () => {
      source.disconnect();
      queued.delete(source);
      void refill();
    };
    queued.add(source);
    const start = Math.max(ctx.currentTime, nextTime);
    source.start(start);
    nextTime = start + MUSIC_STRIDE[mode];
  }

  async function refill() {
    if (loading || signal.aborted) return;
    loading = true;
    try {
      while (queued.size < 2) {
        const buffer = await loadBuffer(ctx, mode + '/' + index, signal);
        if (signal.aborted || !buffer) return;
        schedule(buffer);
        index = (index + 1) % 12;
      }
    } catch {
      if (!signal.aborted) onError();
    } finally {
      loading = false;
    }
  }

  schedule(first);
  void refill();
  return () => {
    controller.abort();
    for (const source of queued) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    queued.clear();
  };
}

function playLoop(gain: GainNode, buffer: AudioBuffer) {
  const ctx = gain.context;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const [a, b] = audibleRange(buffer.getChannelData(0));
  source.loopStart = a / buffer.sampleRate;
  source.loopEnd = b / buffer.sampleRate;
  source.connect(gain);
  source.start(0, source.loopStart + Math.random() * (source.loopEnd - source.loopStart));
  return () => {
    source.stop();
    source.disconnect();
  };
}

export class AmbientSoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voice: Voice | null = null;
  private fading?: Promise<void>;
  private decoder?: OfflineAudioContext;
  private pending: AbortController | null = null;
  private wanted: SoundMode = 'off';
  private volume = 0.6;
  private desired: SoundMode = 'off';
  private previewMode: SoundTrack | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  onError?: (mode: SoundTrack) => void;

  /** WebKit 需要在用户手势里解锁。 */
  unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx({ sampleRate: 44100 });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume * MAX_GAIN;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume * MAX_GAIN, this.ctx.currentTime, 0.08);
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  get previewing() { return this.previewMode; }
  get playing() { return this.voice?.mode ?? null; }

  setMode(mode: SoundMode): void {
    this.desired = mode;
    this.apply();
  }

  stop(): void {
    this.setMode('off');
  }

  preview(mode: SoundTrack, ms = 8000): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewMode = mode;
    this.previewTimer = setTimeout(() => this.endPreview(), ms);
    this.apply();
  }

  private clearPreview(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewTimer = null;
    this.previewMode = null;
  }

  endPreview(): void {
    if (this.previewMode === null) return;
    this.clearPreview();
    this.apply();
  }

  private apply(): void {
    const mode = this.previewMode ?? this.desired;
    if (mode !== this.wanted) {
      this.wanted = mode;
      this.pending?.abort();
      if (mode === 'off') this.fadeOut();
      else if (!this.pending) void this.loadLatest();
    }
    this.listeners.forEach(fn => fn());
  }

  /** fetch 可中止，decodeAudioData 不可中止。一次只解码一段，快速连点时直接跳到最后一项。 */
  private async loadLatest(): Promise<void> {
    while (this.wanted !== 'off' && this.wanted !== this.playing) {
      const mode: SoundTrack = this.wanted;
      const controller = new AbortController();
      this.pending = controller;
      const { signal } = controller;
      let gain: GainNode | undefined;
      try {
        // 连点时先等上一段淡出，避免第三段解码缓存与前两段重叠。
        if (this.fading) await this.fading;
        if (signal.aborted) continue;
        this.unlock();
        if (!this.ctx || !this.master) throw new Error('Web Audio unavailable');
        const music = mode === 'piano' || mode === 'ambient';
        // 环境音 24 kHz 双声道，两段最长录音交叠时仍低于 26 MiB。音乐保持 44.1 kHz。
        const buffer = music
          ? await loadBuffer(this.ctx, mode + '/0', signal)
          : await loadBuffer(this.decoder ??= new OfflineAudioContext(2, 1, 24000), SOURCES[mode], signal);
        if (!buffer || signal.aborted) continue;
        gain = this.ctx.createGain();
        gain.gain.value = 0;
        gain.connect(this.master);
        const dispose = music ? playMusic(mode, gain, buffer, () => {
          if (this.voice?.gain !== gain || this.wanted !== mode) return;
          this.onError?.(mode);
          this.fadeOut();
          this.wanted = 'off';
          if (this.previewMode && this.desired !== mode) this.endPreview();
          else {
            this.clearPreview();
            this.listeners.forEach(fn => fn());
          }
        }) : playLoop(gain, buffer);
        this.fadeOut();
        gain.gain.setValueAtTime(0, this.ctx.currentTime);
        gain.gain.linearRampToValueAtTime(1, this.ctx.currentTime + FADE_IN);
        this.voice = { mode, gain, dispose };
      } catch {
        if (signal.aborted) continue;
        this.onError?.(mode);
        this.clearPreview();
        this.wanted = this.desired === mode ? 'off' : this.desired;
        if (this.wanted === 'off') this.fadeOut();
      } finally {
        if (gain && this.voice?.gain !== gain) gain.disconnect();
        this.pending = null;
        this.listeners.forEach(fn => fn());
      }
    }
  }

  private fadeOut(): void {
    const v = this.voice;
    if (!v || !this.ctx) return;
    this.voice = null;
    const t = this.ctx.currentTime;
    const current = v.gain.gain.value;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(current, t);
    v.gain.gain.linearRampToValueAtTime(0, t + FADE_OUT);
    this.fading = new Promise<void>(resolve => {
      setTimeout(() => {
        v.dispose();
        v.gain.disconnect();
        resolve();
      }, FADE_OUT * 1000 + 50);
    });
  }
}

export const soundEngine = new AmbientSoundEngine();
