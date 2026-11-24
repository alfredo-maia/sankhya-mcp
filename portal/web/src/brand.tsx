import { useId } from 'react';

/**
 * Marca DM Tech: o monograma "DM" do site (dmtecnologia.com.br/LOGO_DM_ICON.svg),
 * traço em degradê teal → ciano sobre o grafite da marca. O ladrilho escuro vale
 * nos dois temas: o degradê claro some sobre branco. Sem o brilho neon do site,
 * que borra em 24–32 px.
 */
export function DmMark({ size = 32, title }: { size?: number; title?: string }) {
  const id = useId().replace(/:/g, '');
  const grad = `dm-grad-${id}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 110 100"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      style={{ flexShrink: 0, display: 'block' }}
    >
      <defs>
        <linearGradient id={grad} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#64FFDA" />
          <stop offset="100%" stopColor="#00BFFF" />
        </linearGradient>
      </defs>
      <rect width="110" height="100" rx="22" fill="#080A0F" />
      <g
        fill="none"
        stroke={`url(#${grad})`}
        strokeWidth="8"
        strokeLinecap="round"
        strokeLinejoin="round"
        transform="translate(11 10) scale(0.8)"
      >
        <path d="M 15 15 L 15 85 L 45 85 C 65 85 65 15 45 15 L 15 15" />
        <path d="M 45 85 L 45 15 L 70 50 L 95 15 L 95 85" />
      </g>
    </svg>
  );
}
