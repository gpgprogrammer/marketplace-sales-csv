import { normHeader } from "./csv";
import { parseCents, type Cents } from "./money";

/** Header-name access to a CSV grid. Lookups are by name because marketplaces reorder and add columns. */
export class Table {
  readonly headerRow: number;
  readonly headers: string[];
  private index = new Map<string, number>();

  constructor(readonly rows: string[][], headerRow: number) {
    this.headerRow = headerRow;
    this.headers = rows[headerRow].map(normHeader);
    this.headers.forEach((h, i) => {
      if (h && !this.index.has(h)) this.index.set(h, i);
    });
  }

  static find(rows: string[][], required: string[]): Table | null {
    const limit = Math.min(rows.length, 40);
    for (let i = 0; i < limit; i++) {
      const set = new Set(rows[i].map(normHeader));
      if (required.every((r) => set.has(r))) return new Table(rows, i);
    }
    return null;
  }

  has(...names: string[]): boolean {
    return names.some((n) => this.index.has(n));
  }

  text(row: string[], ...names: string[]): string {
    for (const n of names) {
      const i = this.index.get(n);
      if (i !== undefined) {
        const v = (row[i] ?? "").trim();
        return v === "--" ? "" : v;
      }
    }
    return "";
  }

  money(row: string[], ...names: string[]): Cents {
    return this.maybeMoney(row, ...names) ?? 0;
  }

  maybeMoney(row: string[], ...names: string[]): Cents | null {
    for (const n of names) {
      const i = this.index.get(n);
      if (i !== undefined) return parseCents(row[i]);
    }
    return null;
  }

  *body(): Generator<{ row: string[]; line: number }> {
    for (let i = this.headerRow + 1; i < this.rows.length; i++) yield { row: this.rows[i], line: i + 1 };
  }
}
