// Catálogo de treinamentos (árvore categoria → episódio). Fica num manifest.json
// na pasta de mídia (volume do host), para adicionar episódio sem rebuild.

export type EpisodeStatus = 'pronto' | 'planejado';

export interface Episode {
  id: string;
  title: string;
  desc?: string;
  /** nome do arquivo .mp4 na pasta de mídia; ausente = ainda não gravado. */
  video?: string | null;
  durationSec?: number;
  status?: EpisodeStatus;
  /** 'overview' mostra também o diagrama de arquitetura na página. */
  kind?: 'video' | 'overview';
}

export interface Category {
  id: string;
  title: string;
  episodes: Episode[];
}

export interface TrainingManifest {
  categories: Category[];
  updatedAt?: string;
}
