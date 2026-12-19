import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Check, ChevronDown, ChevronUp, CloudLightning, CloudRain, Droplets, Flame, Orbit, Piano, Play, Square, Trees, Volume2, VolumeX, Waves } from 'lucide-react';
import { SOUND_LABEL, SOUND_TRACKS, type SoundTrack } from '../domain/types';
import { useSandglassStore } from '../store/useSandglassStore';
import { soundEngine } from '../utils/soundEngine';
import { AnchoredPopover } from './AnchoredPopover';
import './soundscapes.css';

const scenes = {
  sand: [Droplets, 5, '山间流水'],
  rain: [CloudRain, 3, '密集雨点'],
  deep: [Waves, 5, '潮起潮落'],
  forest: [Trees, 2, '风声鸟鸣'],
  fire: [Flame, 1, '木柴轻响'],
  night: [CloudLightning, 5, '细雨远雷'],
  piano: [Piano, 4, '微光'],
  ambient: [Orbit, 3, '远星'],
} as const;

function Wave() {
  return <span className="sg-sound-wave" aria-hidden="true"><i /><i /><i /><i /></span>;
}

function Volume() {
  const volume = useSandglassStore(s => s.settings.soundVolume);
  const updateSettings = useSandglassStore(s => s.updateSettings);
  return (
    <label className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
      <Volume2 size={14} />音量
      <input type="range" min={0} max={100} step={5} value={Math.round(volume * 100)}
        onChange={e => {
          const v = Number(e.target.value) / 100;
          soundEngine.setVolume(v);
          void updateSettings({ soundVolume: v });
        }}
        aria-label="专注音景音量" className="min-w-0 flex-1 accent-[var(--accent)]" />
      <span className="num w-9 text-right">{Math.round(volume * 100)}%</span>
    </label>
  );
}

export function SoundscapePicker() {
  const { soundMode, preferredSound, motion } = useSandglassStore(s => s.settings);
  const full = useSandglassStore(s => s.hyperfocusOpen);
  const select = useSandglassStore(s => s.setSoundMode);
  const preview = useSyncExternalStore(soundEngine.subscribe, () => soundEngine.previewing);
  const playing = useSyncExternalStore(soundEngine.subscribe, () => soundEngine.playing);
  // 全屏会盖住设置页但不会卸载它，离开试听界面时交还给当前计时。
  useEffect(() => {
    if (!full) return () => soundEngine.endPreview();
  }, [full]);
  return (
    <div className="@container pb-3" data-motion={motion}>
      <div role="group" aria-label="选择专注音景" className="grid grid-cols-2 gap-2 @min-[652px]:grid-cols-4">
        {SOUND_TRACKS.map(key => {
          const [Icon, tone, detail] = scenes[key];
          const name = SOUND_LABEL[key];
          const selected = key === soundMode;
          const listening = preview === key;
          return (
            <div key={key} className="sg-sound-card flex min-w-0 items-center rounded-[var(--radius-md)]"
              data-selected={selected} style={{ '--tone': 'var(--proj-' + tone + ')' } as CSSProperties}>
              <button type="button" aria-label={'选择' + name} aria-pressed={selected} onClick={() => {
                soundEngine.endPreview();
                void select(key);
              }} className="flex min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-3 text-left">
                <span className="sg-sound-icon relative grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-sm)]">
                  <Icon size={18} strokeWidth={1.7} />
                  {selected && <Check size={14} strokeWidth={3} className="absolute -right-1 -bottom-1 rounded-full bg-[var(--accent)] p-[2px] text-[var(--on-accent)]" />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium">{name}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-[var(--ink-muted)]">{detail}</span>
                </span>
              </button>
              <button type="button" aria-pressed={listening} aria-label={(listening ? '停止试听' : '试听') + name}
                title={listening ? '停止试听' : '试听' + name + ' 8 秒'} onClick={() => {
                  if (listening) soundEngine.endPreview();
                  else soundEngine.preview(key);
                }}
                className="sg-sound-listen mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--ink-secondary)] hover:bg-[var(--badge-bg)] hover:text-[var(--accent-ink)]">
                {playing === key && <Wave />}
                {listening ? <Square size={11} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className="flex items-center gap-1.5 text-xs text-[var(--ink-secondary)]">
          {playing && <Wave />}
          {preview ? '正在试听 · ' + SOUND_LABEL[preview] : soundMode === 'off' ? '已关闭 · 开启时使用' + SOUND_LABEL[preferredSound]
            : (playing === soundMode ? '正在播放 · ' : '专注时播放 · ') + SOUND_LABEL[soundMode]}
        </span>
        <div className="w-[230px] max-w-full"><Volume /></div>
      </div>
    </div>
  );
}

/** 首页与全屏共用一份偏好。未计时或暂停时只选音景，不主动播放。 */
export function FocusSoundMenu({ surface }: { surface: 'calm' | 'detail' | 'fullscreen' }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const { soundMode, motion, motif } = useSandglassStore(s => s.settings);
  const select = useSandglassStore(s => s.setSoundMode);
  const playing = useSyncExternalStore(soundEngine.subscribe, () => soundEngine.playing);
  const close = () => {
    setOpen(false);
    anchor.current?.focus({ preventScroll: true });
  };
  const Icon = soundMode === 'off' ? VolumeX : scenes[soundMode][0];
  const full = surface === 'fullscreen';
  const Chevron = full ? ChevronUp : ChevronDown;
  const label = SOUND_LABEL[soundMode];
  const buttonStyle = full ? 'px-2 py-1 hover:bg-white/10' : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] ' +
    (surface === 'detail' ? 'h-8 w-6' : 'h-7 px-2');
  return <>
    <button type="button" ref={anchor} onClick={() => setOpen(!open)} data-motion={motion}
      aria-label={'专注音景 · ' + label} title={'切换专注音景 · ' + label} aria-expanded={open} aria-haspopup="dialog"
      className={'inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-btn)] text-xs ' + buttonStyle}>
      {surface !== 'detail' && <>{playing ? <Wave /> : <Icon size={14} />}{soundMode === 'off' ? '音景' : label}</>}
      <Chevron size={12} />
    </button>
    <AnchoredPopover open={open} onClose={close} anchor={anchor} width={276} darkMotif={full ? motif : undefined} align="end" label="专注音景">
      <div className="mb-2 flex items-center justify-between px-1 text-xs text-[var(--ink-primary)]">
        <span className="font-semibold">专注音景</span>
        <button type="button" className="sg-link flex items-center gap-1 py-1" autoFocus={soundMode === 'off'} aria-pressed={soundMode === 'off'}
          onClick={() => { void select('off'); close(); }}><VolumeX size={13} />静音</button>
      </div>
      <div className="grid grid-cols-2 gap-1">
        {SOUND_TRACKS.map(key => <SceneOption key={key} track={key} checked={soundMode === key}
          onSelect={() => { void select(key); close(); }} />)}
      </div>
      <div className="mt-2 border-t border-[var(--hairline)] px-1 pt-3 pb-1"><Volume /></div>
    </AnchoredPopover>
  </>;
}

function SceneOption({ track, checked, onSelect }: { track: SoundTrack; checked: boolean; onSelect: () => void }) {
  const [Icon, tone] = scenes[track];
  return (
    <button type="button" aria-pressed={checked} autoFocus={checked} onClick={onSelect}
      className="flex items-center gap-2 rounded-[var(--radius-sm)] px-2 py-2 text-xs text-[var(--ink-primary)] hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)]">
      <Icon size={15} style={{ color: 'var(--proj-' + tone + ')' }} />{SOUND_LABEL[track]}
      {checked && <Check size={12} className="ml-auto text-[var(--accent-ink)]" />}
    </button>
  );
}
