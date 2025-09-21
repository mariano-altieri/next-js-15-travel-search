/** Return ISO week label "YYYYWww" for a UTC date */
export function isoWeekLabel(dUTC: Date): string {
    const d = new Date(Date.UTC(dUTC.getUTCFullYear(), dUTC.getUTCMonth(), dUTC.getUTCDate()));
    const day = (d.getUTCDay() + 6) % 7;         // Mon=0..Sun=6
    const thu = new Date(d); thu.setUTCDate(d.getUTCDate() - day + 3);
    const week1 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 4));
    const w = 1 + Math.round(((thu.getTime() - week1.getTime()) / 86400000 - 3 + ((week1.getUTCDay() + 6) % 7)) / 7);
    return `${thu.getUTCFullYear()}W${String(w).padStart(2, "0")}`;
  }
  
  export function weekBuckets(from: Date, to: Date): string[] {
    const set = new Set<string>();
    const cur = new Date(from);
    while (cur <= to) {
      set.add(isoWeekLabel(cur));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return Array.from(set.values()).sort();
  }
  