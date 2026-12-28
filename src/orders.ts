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
  for (const t of txns) {
    if (t.kind !== "sale" || !t.orderId) continue;
    const list = sales.get(id(t));
    if (list) list.push(t);
    else sales.set(id(t), [t]);
  }
  for (const row of txns) {
    if (row.kind === "sale" || row.kind === "movement" || !row.orderId) continue;
    const found = sales.get(id(row));
    if (!found) continue;
    const same = row.group ? found.filter((s) => s.group === row.group) : [];
    const all = same.length ? same : found;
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
      const list = out.get(s.key);
      if (list) list.push({ row, parts });
      else out.set(s.key, [{ row, parts }]);
    });
  }
  return out;
}

export interface SaleState {
  sold: Cents;
  /** Money back to the buyer, without any sales tax the seller had collected. */
  refunded: Cents;
  /** Sales tax the seller had collected and gave back with the refund. */
  taxBack: Cents;
  /** Selling costs tied to this sale, as a negative number. */
  fees: Cents;
  /** The day refunds reached the whole price, if they did. */
  refundedOn: string | null;
  /** The day refunds reached the item's price. The seller may have kept the shipping, but the item normally came back. */
  returnedOn: string | null;
}

/** Where a sale ended up once its refunds and fees are counted, up to a given day. */
export function saleState(sale: Txn, shares: Share[] = [], until = "9999"): SaleState {
  const sold = soldFor(sale);
  const tax = sale.parts.sellerTax ?? 0;
  let back = 0;
  let refunded = 0;
  let fees = 0;
  const item = sold - (sale.parts.shipping ?? 0);
  let refundedOn: string | null = null;
  let returnedOn: string | null = null;
  const rows = [{ row: sale, parts: sale.parts }, ...shares].filter((s) => s.row.date <= until).sort((a, b) => a.row.date.localeCompare(b.row.date));
  for (const s of rows) {
    fees += pick(s.parts, ...SELLING);
    back -= pick(s.parts, "refund", "dispute");
    // The refund row is one number, so tax the seller collected comes back in proportion.
    refunded = tax > 0 && sold > 0 ? back - Math.round((back * tax) / (sold + tax)) : back;
    // A dispute the seller wins gives the money back, so this can go either way.
    if (sold > 0 && refunded >= sold) refundedOn ??= s.row.date;
    else refundedOn = null;
    if (item > 0 && refunded >= item) returnedOn ??= s.row.date;
    else returnedOn = null;
  }
  return { sold, refunded, taxBack: back - refunded, fees, refundedOn, returnedOn };
}

/**
 * What a sale made, or null while its cost is missing. `used` is the part of the cost counted this year,
 * which is nothing for an item that came back.
 */
export function saleProfit(s: SaleState, paid: Cents | undefined, used: Cents | undefined, byItem: boolean, cameBack = s.returnedOn !== null): Cents | null {
  const cost = byItem ? used || (paid === undefined && !cameBack ? null : 0) : cameBack ? 0 : paid ?? null;
  return cost === null ? null : s.sold - s.refunded - s.taxBack + s.fees - cost;
}
