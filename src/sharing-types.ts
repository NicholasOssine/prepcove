import type { StoredChapter, StoredWorkspace } from './storage.js';

export type CollectionSnapshot = Pick<StoredWorkspace, 'name' | 'groups' | 'coverColour' | 'side'> & {
  chapters: (Pick<StoredChapter, 'uid' | 'title' | 'subtitle' | 'group' | 'side'> & { pgn: string })[];
};

export type CollectionVisibility = 'private' | 'unlisted' | 'public';

export interface CollectionSummary {
  id: string;
  title: string;
  author: string;
  opening: string;
  purpose: string;
  visibility: CollectionVisibility;
  allowCopy: boolean;
  live: boolean;
  editor?: string;
}

export interface SharedCollection {}

export interface SharedPosition {
  entry: number;
  path: string;
}
