import { sum, type Cents } from "../money";
import type { Bucket, Issue, ParsedFile, Parts, PlatformId, Txn } from "../types";

export const add = (parts: Parts, bucket: Bucket, value: Cents): void => {
  if (value !== 0) parts[bucket] = (parts[bucket] ?? 0) + value;
};

export const partsTotal = (parts: Parts): Cents => sum(Object.values(parts) as number[]);

/** Excel shortens long numbers when it saves a CSV, so 385000001234 comes back as 3.85E+11. Both read the same here. */
export const sameId = (s: string): string => (/^\d{12,}$|^\d(\.\d+)?E\+\d+$/i.test(s) ? Number(s).toExponential(5) : s);

/** 2:05 PM, 14:05 and Excel's 0.586806 are the same time. */
export function clock(s: string): string {
  const show = (h: number, m: number) => `${h}:${String(m).padStart(2, "0")}`;
  if (/^0?\.\d+$/.test(s)) {
    const n = Math.floor(Number(s) * 1440 + 0.02);
    return show(Math.floor(n / 60), n % 60);
  }
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?/i.exec(s);
  return m ? show(m[3] ? (Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0) : Number(m[1]), Number(m[2])) : s;
}

export class Collector {
  readonly out: ParsedFile;
  private seen = new Map<string, number>();
  private mismatches: number[] = [];
  private unknown = new Map<string, number>();
  private badDates: number[] = [];
  private noTotal: number[] = [];

  constructor(platform: PlatformId, file: string) {
    this.out = { platform, file, txns: [], issues: [], skipped: {}, cancelled: [] };
  }

  skip(reason: string): void {
    this.out.skipped[reason] = (this.out.skipped[reason] ?? 0) + 1;
  }

  issue(issue: Omit<Issue, "file">): void {
    this.out.issues.push({ ...issue, file: this.out.file });
  }

  unknownType(type: string): void {
    this.unknown.set(type, (this.unknown.get(type) ?? 0) + 1);
  }

  badDate(line: number): void {
    this.badDates.push(line);
  }

  /** A real transaction with no total. It can't be counted, so the seller has to hear about it. */
  leftOut(line: number): void {
    this.noTotal.push(line);
    this.skip("Transactions with no total");
  }

  /**
   * Adds a row. If its parts don't add up to the net the marketplace printed,
   * the difference goes to "unclassified" where the seller can see it.
   */
  push(t: Omit<Txn, "key" | "platform" | "file"> & { identity: string }): void {
    const { identity, ...rest } = t;
    const gap = rest.net - partsTotal(rest.parts);
    if (gap !== 0) {
      add(rest.parts, "unclassified", gap);
      this.mismatches.push(rest.row);
    }
    for (const k of Object.keys(rest.parts) as Bucket[]) if (rest.parts[k] === 0) delete rest.parts[k];
    // Identical rows are real (two 20c listing fees on one day), so number the repeats
    // inside a file. Overlapping downloads then collapse; genuine repeats survive.
    const n = (this.seen.get(identity) ?? 0) + 1;
    this.seen.set(identity, n);
    this.out.txns.push({ ...rest, key: `${this.out.platform}|${identity}|${n}`, platform: this.out.platform, file: this.out.file });
  }

  done(): ParsedFile {
    if (!this.out.txns.length && !this.badDates.length && !this.out.issues.some((i) => i.level === "error"))
      this.issue({ level: "error", code: "empty", message: "We recognised this report, but it has no transactions in it. Check the date range you picked before downloading." });
    const lines = (a: number[]) => a.slice(0, 5).join(", ") + (a.length > 5 ? ` and ${a.length - 5} more` : "");
    for (const [type, count] of this.unknown)
      this.issue({ level: "warn", code: "unknown-type", message: `${count} row${count > 1 ? "s have" : " has"} a type we don't recognise: "${type}". The amount is counted under "Needs a look", not dropped.` });
    if (this.mismatches.length)
      this.issue({ level: "warn", code: "row-mismatch", message: `The columns on ${this.mismatches.length} row${this.mismatches.length > 1 ? "s" : ""} don't add up to the net amount shown (line ${lines(this.mismatches)}). The difference is under "Needs a look".` });
    if (this.noTotal.length)
      this.issue({ level: "warn", code: "no-total", message: `${this.noTotal.length} transaction${this.noTotal.length > 1 ? "s have" : " has"} no total (line ${lines(this.noTotal)}), so ${this.noTotal.length > 1 ? "they aren't" : "it isn't"} counted. A fresh download may fill ${this.noTotal.length > 1 ? "them" : "it"} in.` });
    if (this.badDates.length)
      this.issue({ level: "error", code: "bad-date", message: `${this.badDates.length} row${this.badDates.length > 1 ? "s have" : " has"} a date we couldn't read (line ${lines(this.badDates)}), so ${this.badDates.length > 1 ? "they are" : "it is"} not in your totals.` });
    return this.out;
  }
}
