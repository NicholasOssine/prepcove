export function inOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  const place = new Map(order.map((id, index) => [id, index]));
  return [...items].sort((a, b) => (place.get(a.id) ?? -1) - (place.get(b.id) ?? -1));
}

export function placeBeside(order: string[], id: string, target: string | null, after: boolean): string[] {
  if (id === target) return order;
  const rest = order.filter((other) => other !== id);
  const at = target === null ? -1 : rest.indexOf(target);
  rest.splice(at < 0 ? rest.length : at + Number(after), 0, id);
  return rest;
}
