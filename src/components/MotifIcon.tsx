import type { MotifKey } from '../domain/types';

/** 主题小图标：流沙像素沙漏 / 潮汐双波 / 星轨行星与轨道 / 松林 */
export function MotifIcon({ motif, size = 16, className = '' }: { motif: MotifKey; size?: number; className?: string }) {
  if (motif === 'forest') {
    return <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden>
      <path d="M8 0.7 3.8 6h2L2.6 10H5l-3 3.5h5v2h2v-2h5L11 10h2.4L10.2 6h2Z" />
    </svg>;
  }
  if (motif === 'tide') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className={className} aria-hidden="true">
        <path d="M1.5 6c2-2 3.5-2 5.5 0s3.5 2 5.5 0" />
        <path d="M1.5 11c2-2 3.5-2 5.5 0s3.5 2 5.5 0" />
      </svg>
    );
  }
  if (motif === 'meridian') {
    // 带环行星 + 一颗卫星（与菜单栏图标同形）：前半环压在行星上，用遮罩留一道缝
    const id = `sg-ring-gap-${size}`;
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" className={className} aria-hidden="true">
        <defs>
          <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="16" height="16">
            <rect width="16" height="16" fill="white" />
            <path d="M0.54 11.66 A7 2.1 -18 0 0 13.86 7.34" stroke="black" strokeWidth="2.5" fill="none" />
          </mask>
        </defs>
        <path d="M13.86 7.34 A7 2.1 -18 0 0 0.54 11.66" />
        <circle cx="7.2" cy="9" r="3.6" fill="currentColor" stroke="none" mask={`url(#${id})`} />
        <path d="M0.54 11.66 A7 2.1 -18 0 0 13.86 7.34" />
        <circle cx="13.6" cy="2.6" r="1.3" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" className={className} aria-hidden="true">
      <rect x="3" y="1" width="10" height="2" />
      <rect x="3" y="13" width="10" height="2" />
      <rect x="4" y="3" width="2" height="2" />
      <rect x="10" y="3" width="2" height="2" />
      <rect x="6" y="5" width="4" height="2" />
      <rect x="7" y="7" width="2" height="2" />
      <rect x="5" y="9" width="2" height="2" />
      <rect x="9" y="9" width="2" height="2" />
      <rect x="4" y="11" width="8" height="2" />
    </svg>
  );
}
