export interface SearchIndex {
  openings: Record<string, number>; positions: Record<string, number>; sans: Record<string, number>;
  names: [string, number][]; entries: number;
  lines?: number;
  sides?: { white: number; black: number };
}
export interface SearchRow { id: string; title: string; opening: string; author: string; author_handle?: string; side?: string;
  tags?: string }
export function indexCollection(data: { chapters: { title?: string; subtitle?: string; group?: string; pgn?: string }[] }): Promise<SearchIndex>;
export function namesOnly(data: { chapters: { title?: string; subtitle?: string; group?: string }[] }): SearchIndex;
export function searchRows<Row extends SearchRow>(text: string, rows: Row[], indexOf: (id: string) => SearchIndex | undefined): { row: Row; match: number }[];
