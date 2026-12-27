import type { MotifKey } from '../../domain/types';

// 月复盘扉页。用主题色叠出远近三层，图案不编码时长，格内的刻度才表示每日目标。
const pine = 'M0 0h1v2h1v2h1v1H2v1h1v1h1v2H3v1h1v1h1v2H1v2H0v-2h-4v-2h1v-1h1V9h-1V7h1V6h1V5h-1V4h1V2h1z';
const spark = 'M0 -2h1v2h2v1H1v2H0V1h-2V0h2z';

export function MonthLandscape({ motif, compact = false }: { motif: MotifKey; compact?: boolean }) {
  const stars = motif === 'meridian';
  const sea = motif === 'tide';
  return (
    <svg aria-hidden className={compact ? 'device-scene' : 'sg-month-scene'} viewBox={compact ? '100 0 96 40' : '0 0 196 40'}
      preserveAspectRatio="xMaxYMax slice" shapeRendering="crispEdges" fill="currentColor">
      <g fill="var(--mood-3)">
        <path opacity=".13" d="M128 2h12v1h3v2h2v2h2v4h1v8h-1v4h-2v2h-2v2h-3v1h-12v-1h-3v-2h-2v-2h-2v-4h-1v-8h1V7h2V5h2V3h3z" />
        <path d={stars
          ? 'M136 7h3v1h2v2h1v2h1v6h-1v2h-2v1h-2v1h-6v-1h-2v-1h-2v-3h2v1h5v-1h2v-1h1v-2h1v-4h-1V8h-2z'
          : 'M130 7h8v1h2v2h2v2h1v7h-1v2h-2v2h-2v1h-8v-1h-2v-2h-2v-2h-1v-7h1v-2h2V8h2z'} />
      </g>
      {stars ? (
        <g fill="var(--heat-3)">
          {[[31, 18], [81, 6], [103, 17], [159, 11], [187, 6]].map(([x, y]) => <path key={x} d={spark} transform={`translate(${x} ${y})`} />)}
          <path d="M48 10h1v1h-1zM93 13h1v1h-1zM118 3h1v1h-1zM175 15h1v1h-1zM68 19h1v1h-1zM148 19h1v1h-1zM64 14h4v-1h4v-1h4v-1h3v-1h3v1h-3v1h-3v1h-4v1h-4v1h-4z" />
        </g>
      ) : (
        <>
          <path opacity=".25" d="M43 11h6V9h4V8h8v1h3v2h7v1H43zM85 6h9V5h7v1h4v1H85zM153 13h8v-2h4V9h7v1h3v2h7v1h5v1h-34zM114 15h9v-1h6v1h5v1h-20z" />
          <path d="M83 15h2v1h1v-1h2v1h-1v1h-3v-1h-1zM90 11h2v1h1v-1h2v1h-1v1h-3v-1h-1z" />
        </>
      )}
      <path opacity=".28" d="M0 30h27v-2h10v-2h7v-2h6v-2h5v-2h10v1h6v2h7v1h10v-1h8v-2h6v-1h6v-2h6v1h5v2h6v2h20v-2h7v-2h4v-1h6v2h8v2h9v-1h6v-2h11v22H0z" />
      {sea ? (
        <>
          <path fill="var(--heat-2)" d="M0 25h196v15H0z" />
          <path d="M0 34h30v-2h9v-1h10v1h11v2h13v-1h11v-1h20v2h16v1h13v1h12v-2h9v-1h8v-1h10v1h8v2h16v5H0zM98 29h15v1H98zM85 27h9v1h-9zM175 27h12v1h-12zM152 27h18v1h-2v1h-14v-1h-2zM161 16h1v10h-9v-2h2v-2h2v-2h2v-2h2zM163 20h1v2h2v2h2v2h-5z" />
          <path fill="var(--bg-surface)" d="M127 26h14v1h-14zM121 28h13v1h-13zM131 30h13v1h-13zM125 32h11v1h-11zM109 36h15v1h-15zM37 34h9v1h-9zM164 35h9v1h-9z" />
        </>
      ) : (
        <>
          <path opacity=".48" d="M0 32h24v-1h9v-1h24v1h19v-1h8v-2h7v-1h4v-2h8v-1h9v1h5v1h4v1h4v2h5v1h9v1h12v-2h5v-1h5v-2h6v-1h8v1h8v1h13v13H0z" />
          <path d="M0 36h18v-1h18v-2h7v-1h7v-2h7v-1h10v1h7v2h7v2h6v1h8v1h22v-1h9v-1h8v-1h7v-1h7v-2h6v-1h7v-1h7v1h5v1h8v2h9v1h6v7H0z" />
          {motif === 'forest' && [[52, 23], [60, 16], [68, 21], [144, 19], [154, 15], [164, 18], [178, 10], [188, 16]].map(([x, y]) => <path key={x} d={pine} transform={`translate(${x} ${y}) scale(1 ${(35 - y) / 15})`} />)}
          {motif === 'sandglass' && <path d="M163 30V22h-3v-1h-1v-4h2v3h2v-6h2v10h2v-4h2v5h-1v1h-3v4zM73 33v-6h-2v-3h1v2h1v-4h2v11zM176 32v-7h2v3h1v-2h1v3h-2v3z" />}
          <path fill="var(--bg-surface)" opacity=".48" d="M48 35h4v1h-4zM55 33h9v1h-9zM63 37h4v1h-4zM142 36h4v1h-4zM149 34h8v1h-8zM165 32h4v1h-4zM172 36h3v1h-3z" />
        </>
      )}
    </svg>
  );
}
