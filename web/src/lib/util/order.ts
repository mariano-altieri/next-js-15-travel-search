export function orderById<T extends { id: string }>(rows: T[], idsInOrder: string[]): T[] {
    const map = new Map(rows.map(r => [r.id, r]));
    const out: T[] = [];
    for (const id of idsInOrder) {
      const row = map.get(id);
      if (row) out.push(row);
    }
    return out;
}
  