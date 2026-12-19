import { MOOD_LABELS, moodColor } from '../domain/dailyReview';

// 16 × 16 像素格。小尺寸的周历和月历也能单靠眼睛和嘴型读出表情。
const faces = [
  'M3 5h2v1h1v1H4V6H3zM13 5h-2v1h-1v1h2V6h1zM5 11v-1h1V9h4v1h1v1H9v-1H7v1z',
  'M3 7h1V6h2v2H3zM13 7h-1V6h-2v2h3zM6 11V10h1V9h2v1h1v1H9v-1H7v1z',
  'M4 6h2v2H4zM10 6h2v2h-2zM6 10h4v1H6z',
  'M4 6h2v2H4zM10 6h2v2h-2zM5 9h1v1h4V9h1v2h-1v1H6v-1H5z',
  'M3 7V6h1V5h2v1h1v1H5V6H4v1zM9 7V6h1V5h2v1h1v1h-2V6h-1v1zM5 9h6v2h-1v1H6v-1H5z',
];

/** 心情图标；放在按钮里、旁边已经写了名字时传 named={false} */
export function MoodIcon({ mood, size = 16, onDark = false, named = true }: { mood: number; size?: number; onDark?: boolean; named?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} shapeRendering="crispEdges"
      className="sg-mood shrink-0" style={{ color: moodColor(mood, onDark) }}
      {...(named ? { role: 'img', 'aria-label': `心情${MOOD_LABELS[mood - 1]}` } : { 'aria-hidden': true })}>
      <path fill="color-mix(in srgb, currentColor 60%, black)" d="M5 0h6v1h2v1h1v1h1v2h1v6h-1v2h-1v1h-1v1h-2v1H5v-1H3v-1H2v-1H1v-2H0V5h1V3h1V2h1V1h2z" />
      <path fill="currentColor" d="M5 1h6v1h2v1h1v2h1v6h-1v2h-1v1h-2v1H5v-1H3v-1H2v-2H1V5h1V3h1V2h2z" />
      <path fill="color-mix(in srgb, currentColor 54%, white)" d="M5 1h6v1h2v2h1v6h-1v2h-2v1H5v-1H3v-1H2V9H1V5h1V3h1V2h2z" />
      <path fill="white" opacity=".75" d="M4 3h2V2h2v1H6v1H4z" />
      <path fill="color-mix(in srgb, currentColor 24%, black)" d={faces[mood - 1]} />
      {mood === 1 && <path fill="var(--progress)" d="M3 7h2v5H3zM11 7h2v5h-2z" />}
      {mood > 3 && <path fill="var(--mood-1)" opacity=".75" d="M2 8h2v1H2zM12 8h2v1h-2z" />}
      {mood === 5 && <path fill="var(--mood-1)" d="M7 11h2v1H7z" />}
    </svg>
  );
}
