import { parseDate } from "../dates";
import { parseCents } from "../money";
import type { ParsedFile, Parts, Sheet } from "../types";
import { add, Collector } from "./shared";

export interface ColumnMap {
  headerRow: number;
  date: number;
  amount: number;
  title?: number;
  shipping?: number;
  tax?: number;
  fees?: number;
  refund?: number;
}

/** For any file we don't know: the seller points at the columns, one sale per row. */
export function parseGeneric(sheet: Sheet, map: ColumnMap): ParsedFile {
  const c = new Collector("generic", sheet.file);
  const at = (row: string[], i: number | undefined) => (i === undefined || i < 0 ? 0 : parseCents(row[i]) ?? 0);
  for (let i = map.headerRow + 1; i < sheet.rows.length; i++) {
    const row = sheet.rows[i];
    const amount = parseCents(row[map.amount]);
    if (amount === null) {
      if (row.some((x) => x.trim())) c.skip("Rows without an amount");
      continue;
    }
    const date = parseDate(row[map.date]);
    if (!date) {
      c.badDate(i + 1);
      continue;
    }
    const parts: Parts = {};
    if (amount >= 0) add(parts, "item", amount);
    else add(parts, "refund", amount);
    add(parts, "shipping", at(row, map.shipping));
    add(parts, "commission", -Math.abs(at(row, map.fees)));
    add(parts, "refund", -Math.abs(at(row, map.refund)));
    const title = map.title !== undefined && map.title >= 0 ? (row[map.title] ?? "").trim() : "";
    c.push({
      identity: row.join("~"),
      kind: amount >= 0 ? "sale" : "refund",
      date,
      orderId: "",
      title: title || "Sale",
      sku: "",
      qty: 1,
      parts,
      net: Object.values(parts).reduce((a, b) => a + (b ?? 0), 0),
      memoTax: at(row, map.tax),
      memoShipping: 0,
      rawType: "Row",
      row: i + 1,
    });
  }
  return c.done();
}
