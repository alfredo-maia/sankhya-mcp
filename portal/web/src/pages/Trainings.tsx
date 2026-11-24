import { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { colors, space } from '../tokens.stylex';
import {
  api,
  ApiError,
  type TrainingEpisode,
  type TrainingManifest,
} from '../api';
import { Card, Badge, Alert, ui } from '../ui';
import { Guide } from './Guide';

const NARROW = '@media (max-width: 820px)';

const s = stylex.create({
  wrap: {
    display: 'grid',
    gridTemplateColumns: '280px 1fr',
    gap: space.lg,
    alignItems: 'start',
    [NARROW]: { gridTemplateColumns: '1fr' },
  },
  tree: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.sm,
    position: 'sticky',
    top: space.lg,
    [NARROW]: { position: 'static' },
  },
  cat: { display: 'flex', flexDirection: 'column', gap: 2 },
  catBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: space.xs,
    border: 'none',
    background: 'transparent',
    color: colors.text,
    fontWeight: 700,
    fontSize: 14,
    padding: `${space.xs} ${space.sm}`,
    cursor: 'pointer',
    textAlign: 'left',
    width: '100%',
  },
  ep: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    border: 'none',
    background: 'transparent',
    color: colors.textMuted,
    fontSize: 14,
    padding: `${space.xs} ${space.sm} ${space.xs} ${space.lg}`,
    borderRadius: 8,
    cursor: 'pointer',
    textAlign: 'left',
    width: '100%',
    position: 'relative',
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.focus}` },
    outlineOffset: -2,
  },
  soonTag: { fontSize: 11, color: colors.textMuted, flexShrink: 0, fontWeight: 400 },
  epActive: { backgroundColor: colors.surfaceAlt, color: colors.text, fontWeight: 600 },
  epName: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  dot: { width: 7, height: 7, borderRadius: 999, flexShrink: 0 },
  dotReady: { backgroundColor: colors.success },
  dotSoon: { backgroundColor: colors.border },

  content: { display: 'flex', flexDirection: 'column', gap: space.md },
  video: { width: '100%', borderRadius: space.radius, border: `1px solid ${colors.border}`, backgroundColor: '#000', display: 'block' },
  soon: {
    display: 'grid',
    placeItems: 'center',
    height: 320,
    borderRadius: space.radius,
    border: `1px dashed ${colors.border}`,
    color: colors.textMuted,
    backgroundColor: colors.surface,
  },
  h: { display: 'flex', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
});

export function Trainings() {
  const [manifest, setManifest] = useState<TrainingManifest | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [loadingVideo, setLoadingVideo] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    api
      .trainingManifest()
      .then((m) => {
        setManifest(m);
        const first = m.categories
          .flatMap((c) => c.episodes)
          .find((e) => e.status === 'pronto' && e.video);
        setSelId(first?.id ?? m.categories[0]?.episodes[0]?.id ?? null);
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : 'Falha ao carregar treinamentos'));
  }, []);

  const episodes = useMemo(
    () => manifest?.categories.flatMap((c) => c.episodes) ?? [],
    [manifest],
  );
  const selected: TrainingEpisode | undefined = episodes.find((e) => e.id === selId);

  // Carrega (ou troca) o vídeo autenticado, revogando a object URL anterior.
  useEffect(() => {
    let alive = true;
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setVideoUrl(null);
    if (selected?.video) {
      setLoadingVideo(true);
      api
        .trainingMediaUrl(selected.video)
        .then((u) => {
          if (!alive) {
            URL.revokeObjectURL(u);
            return;
          }
          urlRef.current = u;
          setVideoUrl(u);
        })
        .catch((e) => setErr(e instanceof ApiError ? e.message : 'Falha ao carregar o vídeo'))
        .finally(() => alive && setLoadingVideo(false));
    }
    return () => {
      alive = false;
    };
  }, [selected?.id, selected?.video]);

  // revoga ao desmontar
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  if (err && !manifest) {
    return (
      <div {...stylex.props(ui.stack)}>
        <h1 {...stylex.props(ui.h1)}>Documentação</h1>
        <Alert kind="err">{err}</Alert>
      </div>
    );
  }

  return (
    <div {...stylex.props(ui.stack)}>
      <h1 {...stylex.props(ui.h1)}>Documentação</h1>
      {err && <Alert kind="err">{err}</Alert>}
      <div {...stylex.props(s.wrap)}>
        {/* árvore */}
        <Card>
          <div {...stylex.props(s.tree)}>
            {manifest?.categories.map((cat) => {
              const open = !collapsed[cat.id];
              return (
                <div key={cat.id} {...stylex.props(s.cat)}>
                  <button
                    type="button"
                    aria-expanded={open}
                    {...stylex.props(s.catBtn)}
                    onClick={() => setCollapsed((c) => ({ ...c, [cat.id]: open }))}
                  >
                    <span aria-hidden="true">{open ? '▾' : '▸'}</span>
                    <span>{cat.title}</span>
                  </button>
                  {open &&
                    cat.episodes.map((ep) => {
                      const ready = ep.status === 'pronto' && !!ep.video;
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          aria-current={ep.id === selId ? 'true' : undefined}
                          {...stylex.props(s.ep, ep.id === selId && s.epActive)}
                          onClick={() => setSelId(ep.id)}
                        >
                          <span
                            aria-hidden="true"
                            {...stylex.props(s.dot, ready ? s.dotReady : s.dotSoon)}
                          />
                          <span {...stylex.props(s.epName)}>{ep.title}</span>
                          {/* o ponto colorido não basta: o estado vai em texto */}
                          <span {...stylex.props(ready ? ui.srOnly : s.soonTag)}>
                            {ready ? 'disponível' : 'em breve'}
                          </span>
                        </button>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </Card>

        {/* conteúdo */}
        <div {...stylex.props(s.content)}>
          {selected ? (
            <>
              <div {...stylex.props(s.h)}>
                <strong {...stylex.props(ui.grow)}>{selected.title}</strong>
                {selected.status === 'pronto' && selected.video ? (
                  <Badge tone="ok">disponível</Badge>
                ) : (
                  <Badge>em breve</Badge>
                )}
                {selected.durationSec ? (
                  <span {...stylex.props(ui.muted)}>
                    {Math.round(selected.durationSec)}s
                  </span>
                ) : null}
              </div>
              {selected.desc && <span {...stylex.props(ui.muted)}>{selected.desc}</span>}

              {selected.video ? (
                videoUrl ? (
                  <video {...stylex.props(s.video)} src={videoUrl} controls playsInline />
                ) : (
                  <div {...stylex.props(s.soon)}>
                    {loadingVideo ? 'Carregando vídeo…' : 'Vídeo indisponível'}
                  </div>
                )
              ) : (
                <div {...stylex.props(s.soon)}>Vídeo em gravação — disponível em breve.</div>
              )}

              {selected.kind === 'overview' && <Guide />}
            </>
          ) : (
            <Card>
              <span {...stylex.props(ui.muted)}>Selecione um episódio na árvore.</span>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
