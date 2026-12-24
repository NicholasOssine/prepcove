export const COVER_COUNT = 8;

export const coverColourVar = (colour: number): string => colour < 6 ? `var(--g${colour})` : `var(--cv${colour})`;

export function coveCover(colour: number, extraClass = ''): string {
  return `<span class="collection-cover cover-${colour}${extraClass ? ` ${extraClass}` : ''}" aria-hidden="true"><svg viewBox="0 0 36 36"><path class="cove" d="M6 23.5c4.7-1.1 7.1-5.6 8.6-11.8 4.1 4.1 8.6 6.2 15.4 6.3-2.9 7.2-8.2 11-15.2 11C10.9 29 7.9 27.2 6 23.5Z"/><path class="wave" d="M8 19.5c4.4.2 7.8 2 10.1 5.3"/></svg></span>`;
}

export const defaultCover = (key: string): number => [...key].reduce((sum, character) => sum + character.charCodeAt(0), 0) % 6;
