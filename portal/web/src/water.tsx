import * as stylex from '@stylexjs/stylex';
import { colors } from './tokens.stylex';

/**
 * Fundo de água: três manchas grandes nas cores da DM (teal, ciano, menta)
 * que derivam devagar, como luz atravessando água. Fica atrás de tudo e só
 * aparece através das lâminas de vidro. Só `transform` anima (compositor), em
 * ciclos longos; com "reduzir movimento" fica parado.
 */
const REDUCED = '@media (prefers-reduced-motion: reduce)';

const driftA = stylex.keyframes({
  '0%': { transform: 'translate3d(0, 0, 0) scale(1)' },
  '100%': { transform: 'translate3d(8vw, 6vh, 0) scale(1.12)' },
});
const driftB = stylex.keyframes({
  '0%': { transform: 'translate3d(0, 0, 0) scale(1.05)' },
  '100%': { transform: 'translate3d(-10vw, -4vh, 0) scale(0.95)' },
});
const driftC = stylex.keyframes({
  '0%': { transform: 'translate3d(0, 0, 0) scale(0.95)' },
  '100%': { transform: 'translate3d(6vw, -8vh, 0) scale(1.1)' },
});

const s = stylex.create({
  layer: {
    position: 'fixed',
    inset: 0,
    zIndex: -1,
    overflow: 'hidden',
    pointerEvents: 'none',
  },
  blob: {
    position: 'absolute',
    width: '72vmax',
    height: '72vmax',
    borderRadius: '50%',
    willChange: 'transform',
    animationDirection: 'alternate',
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-in-out',
    animationPlayState: { default: 'running', [REDUCED]: 'paused' },
  },
  a: {
    top: '-28vmax',
    left: '-18vmax',
    backgroundImage: `radial-gradient(closest-side, ${colors.waterA}, transparent)`,
    animationName: driftA,
    animationDuration: '38s',
  },
  b: {
    top: '10vh',
    right: '-30vmax',
    backgroundImage: `radial-gradient(closest-side, ${colors.waterB}, transparent)`,
    animationName: driftB,
    animationDuration: '46s',
  },
  c: {
    bottom: '-36vmax',
    left: '18vw',
    backgroundImage: `radial-gradient(closest-side, ${colors.waterC}, transparent)`,
    animationName: driftC,
    animationDuration: '54s',
  },
});

export function WaterBackdrop() {
  return (
    <div {...stylex.props(s.layer)} aria-hidden="true">
      <div {...stylex.props(s.blob, s.a)} />
      <div {...stylex.props(s.blob, s.b)} />
      <div {...stylex.props(s.blob, s.c)} />
    </div>
  );
}
