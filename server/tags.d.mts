export interface TagGroup { key: string; label: string; one: boolean; tags: [string, string, string?][] }
export const TAG_GROUPS: TagGroup[];
export const MAX_OPENINGS: number;
export function tagLabel(id: string): string;
export function tagHint(id: string): string;
export function cleanTags(value: unknown): string[];
export const OPENING_NAMES: { name: string; also: string[] }[];
export function openingNamed(text: string): string;
export function cleanOpenings(value: unknown): string[];
export function linesIn(pgn: string): number;
export function tagWords(tags?: string[], openings?: string[]): string;
export function suggestedOpenings(index: { openings: Record<string, number> } | undefined, limit?: number): string[];
export function openingMatches(text: string, limit?: number): string[];
export function tagGroup(id: string): string;
