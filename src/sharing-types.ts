import type { StoredChapter, StoredWorkspace } from './storage.js';

export type CollectionSnapshot = Pick<StoredWorkspace, 'name' | 'groups' | 'coverColour' | 'side' | 'tags' | 'openings'> & {
  chapters: (Pick<StoredChapter, 'uid' | 'title' | 'subtitle' | 'group' | 'side'> & { pgn: string })[];
};

export interface CollectionChanges {
  revision: number;
  updatedAt?: number;
  editor?: string;
  meta?: { name: string; groups?: string[]; side?: 'white' | 'black'; coverColour?: number; tags?: string[]; openings?: string[] };
  order?: string[];
  chapters?: { uid: string; title: string; subtitle: string; group?: string; side?: 'white' | 'black'; pgn: string }[];
  rejected?: string[];
}

export type CollectionVisibility = 'private' | 'unlisted' | 'public';

export interface CollectionSummary {
  id: string;
  saved?: boolean;
  favourites?: number;
  coverColour?: number;
  tags?: string[];
  openings?: string[];
  lines?: number;
  role?: 'owner' | 'collaborator' | 'favourite';
  title: string;
  author: string;
  opening: string;
  side: string;
  purpose: string;
  entries: number;
  visibility: CollectionVisibility;
  revision: number;
  allowCopy: boolean;
  live: boolean;
  updatedAt: number;
  authorHandle?: string;
  editor?: string;
  collaborators?: number;
}

export interface Person { handle: string; name: string; avatar: string; location?: string }

export interface SharedCollection {
  collection: CollectionSummary;
  snapshot: CollectionSnapshot;
  owner: boolean;
  canComment: boolean;
  canEdit: boolean;
  saved: boolean;
  localId?: string;
}

export interface SharedPosition {
  entry: number;
  path: string;
  label: string;
}

export interface LiveState {
  entry: number;
  moves: string[];
  shapes: { orig: string; dest?: string; brush: string }[];
}
