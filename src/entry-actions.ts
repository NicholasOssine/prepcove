export interface ArrowSelection {}

export function advanceSelection(
  visibleIds: number[],
  activeId: number,
  selected: ReadonlySet<number>,
  anchorId: number | null,
  delta: -1 | 1,
  extend: boolean,
  preserve: boolean,
): ArrowSelection {
  if (preserve) return {};
  if (!extend) return {};

  return {};
}
