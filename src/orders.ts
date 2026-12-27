import { sum, type Cents } from "./money";
import type { Bucket, Parts, Txn } from "./types";

export const pick = (p: Parts, ...keys: Bucket[]): Cents => sum(keys.map((k) => p[k] ?? 0));

/** What the buyer paid the seller for one sale: price and shipping, never tax. */
export const soldFor = (t: Txn): Cents => pick(t.parts, "item", "shipping", "discount") - (t.taxInside ?? 0);

export const FEE_BUCKETS: Bucket[] = ["commission", "processing", "listing", "subscription", "feeTax"];
const SELLING: Bucket[] = [...FEE_BUCKETS, "ads", "label"];

/** A sale's part of a refund, label or fee that the marketplace printed on its own row. */
export interface Share {
  row: Txn;
  parts: Parts;
}

/**
 * Refunds, labels and fees sit on their own rows, tied to a sale only by order
 * number. This hands each one to its sale. A row that names an item goes to that
 * item; otherwise it is split by price, and the split always adds back up.
 */
export function ordersBySale(txns: Txn[]): Map<string, Share[]> {
  const id = (t: Txn) => `${t.platform}|${t.orderId}`;
  const sales = new Map<string, Txn[]>();
  const out = new Map<string, Share[]>();
  for (const t of txns) if (t.kind === "sale" && t.orderId) sales.set(id(t), [...(sales.get(id(t)) ?? []), t]);
  for (const row of txns) {
    if (row.kind === "sale" || row.kind === "movement" || !row.orderId) continue;
    const all = sales.get(id(row));
    if (!all) continue;
    const named = all.filter((s) => (row.sku ? s.sku === row.sku : s.title === row.title));
    const to = named.length ? named : all;
    const prices = to.map((s) => Math.max(0, soldFor(s)));
    const weights = sum(prices) ? prices : to.map(() => 1);
    const whole = sum(weights);
    let before = 0;
    to.forEach((s, i) => {
      const after = before + weights[i];
      const parts: Parts = {};
      for (const [k, v] of Object.entries(row.parts) as [Bucket, Cents][]) {
        const mine = Math.round((v * after) / whole) - Math.round((v * before) / whole);
        if (mine) parts[k] = mine;
      }
      before = after;
      out.set(s.key, [...(out.get(s.key) ?? []), { row, parts }]);
    });
  }
  return out;
}

export interface SaleState {
  sold: Cents;
  refunded: Cents;
  /** Selling costs tied to this sale, as a negative number. */
  fees: Cents;
  /** The day refunds reached the whole price, if they did. */
  refundedOn: string | null;
}

/** Where a sale ended up once its refunds and fees are counted, up to a given day. */
export function saleState(sale: Txn, shares: Share[] = [], until = "9999"): SaleState {
  const sold = soldFor(sale);
  let refunded = 0;
  let fees = 0;
  let refundedOn: string | null = null;
  const rows = [{ row: sale, parts: sale.parts }, ...shares].filter((s) => s.row.date <= until).sort((a, b) => a.row.date.localeCompare(b.row.date));
  for (const s of rows) {
    fees += pick(s.parts, ...SELLING);
    const back = -pick(s.parts, "refund", "dispute");
    refunded += back;
    // A dispute the seller wins gives the money back, so this can go either way.
    if (sold > 0 && refunded >= sold) refundedOn ??= s.row.date;
    else refundedOn = null;
  }
  return { sold, refunded, fees, refundedOn };
}
