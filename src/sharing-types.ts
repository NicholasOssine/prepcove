import type { StoredChapter, StoredWorkspace } from './storage.js';

export type CollectionSnapshot = Pick<StoredWorkspace, 'name' | 'groups' | 'coverColour' | 'side'> & {
  chapters: (Pick<StoredChapter, 'uid' | 'title' | 'subtitle' | 'group' | 'side'> & { pgn: string })[];
};

export interface CollectionSummary {
  purpose: string;
  editor?: string;
}

export interface SharedCollection {}
