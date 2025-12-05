export interface GroupedEntry {
  id: number;
  group: string;
}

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

export function draggedIds<T extends GroupedEntry>(entries: T[], pickedId: number, selected: ReadonlySet<number>): number[] {
  if (!selected.has(pickedId)) return [pickedId];
  return entries.filter((entry) => selected.has(entry.id)).map((entry) => entry.id);
}

export function moveEntriesBeside<T extends GroupedEntry>(
  entries: T[],
  movingIds: ReadonlySet<number>,
  targetId: number,
  after: boolean,
): boolean {
  if (!movingIds.size || movingIds.has(targetId)) return false;
  const target = entries.find((entry) => entry.id === targetId);
  if (!target) return false;
  const moving = entries.filter((entry) => movingIds.has(entry.id));
  if (!moving.length) return false;
  const remaining = entries.filter((entry) => !movingIds.has(entry.id));
  const targetIndex = remaining.findIndex((entry) => entry.id === targetId);
  for (const entry of moving) entry.group = target.group;
  remaining.splice(targetIndex + (after ? 1 : 0), 0, ...moving);
  entries.splice(0, entries.length, ...remaining);
  return true;
}

export function moveEntriesToGroup<T extends GroupedEntry>(
  entries: T[],
  movingIds: ReadonlySet<number>,
  group: string,
): boolean {
  const moving = entries.filter((entry) => movingIds.has(entry.id));
  if (!moving.length) return false;
  const remaining = entries.filter((entry) => !movingIds.has(entry.id));
  for (const entry of moving) entry.group = group;
  let insertAt = remaining.length;
  for (let index = remaining.length - 1; index >= 0; index--) {
    if (remaining[index].group === group) { insertAt = index + 1; break; }
  }
  remaining.splice(insertAt, 0, ...moving);
  entries.splice(0, entries.length, ...remaining);
  return true;
}

export function moveGroup(groups: string[], source: string, target: string, after: boolean): boolean {
  if (source === target || !groups.includes(source) || !groups.includes(target)) return false;
  groups.splice(groups.indexOf(source), 1);
  const targetIndex = groups.indexOf(target);
  groups.splice(targetIndex + (after ? 1 : 0), 0, source);
  return true;
}
