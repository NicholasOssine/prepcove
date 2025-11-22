export interface ArrowSelection {
  activeId: number;
  anchorId: number;
  selected: Set<number>;
}

export function advanceSelection(
  visibleIds: number[],
  activeId: number,
  selected: ReadonlySet<number>,
  anchorId: number | null,
  delta: -1 | 1,
  extend: boolean,
  preserve: boolean,
): ArrowSelection {
  const at = Math.max(0, visibleIds.indexOf(activeId));
  const next = Math.max(0, Math.min(visibleIds.length - 1, at + delta));
  const nextId = visibleIds[next] ?? activeId;
  if (preserve) return { activeId: nextId, anchorId: anchorId ?? activeId, selected: new Set(selected) };
  if (!extend) return { activeId: nextId, anchorId: nextId, selected: new Set([nextId]) };

  const anchor = anchorId ?? activeId;
  const anchorIndex = Math.max(0, visibleIds.indexOf(anchor));
  return {
    activeId: nextId,
    anchorId: anchor,
    selected: new Set(visibleIds.slice(Math.min(anchorIndex, next), Math.max(anchorIndex, next) + 1)),
  };
}
