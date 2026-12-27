import { parseDate } from "../dates";
import { formatCents, sum, type Cents } from "../money";
import { Table } from "../table";
import type { Bucket, ParsedFile, Parts, Sheet } from "../types";
import { add, Collector } from "./shared";

/* ---------- TikTok Shop orders export ---------- */
export const matchTiktok = (s: Sheet): Table | null => Table.find(s.rows, ["order id", "sku id", "sku subtotal before discount", "sku seller discount", "original shipping fee", "paid time"]);

/** Shares an amount out in proportion, to the cent. */
function split(amount: Cents, weights: Cents[]): Cents[] {
  const whole = sum(weights);
  if (whole <= 0) return weights.map(() => 0);
  let before = 0;
  return weights.map((w) => {
    const from = Math.round((amount * before) / whole);
    before += w;
    return Math.round((amount * before) / whole) - from;
  });
}

/**
 * One row for each item. TikTok's published formula for box 1a uses these columns:
 * subtotal before discount - seller discount + original shipping - seller shipping
 * discount. The shipping columns repeat on every item but count once for the order.
 */
export function parseTiktok(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("tiktok", sheet.file);
  const orders = new Map<string, Array<{ row: string[]; line: number }>>();
  let short = 0;
  for (const r of t.body()) {
    const id = t.text(r.row, "order id");
    // TikTok puts a row of column descriptions under the headings.
    // 5.76461E+17 is what Excel leaves of an 18-digit order number.
    const cut = /^\d(\.\d+)?E\+?\d+$/i.test(id);
    if (cut || !/\d{5,}/.test(id)) {
      if (cut) short++;
      if (r.row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    if (!t.text(r.row, "paid time")) {
      c.skip("Orders that were never paid");
      continue;
    }
    const list = orders.get(id);
    if (list) list.push(r);
    else orders.set(id, [r]);
  }
  for (const [orderId, rows] of orders) {
    const date = parseDate(t.text(rows[0].row, "paid time"));
    if (!date) {
      for (const r of rows) c.badDate(r.line);
      continue;
    }
    const goods = rows.map(({ row }) => t.money(row, "sku subtotal before discount") - Math.abs(t.money(row, "sku seller discount")));
    const shipping = t.money(rows[0].row, "original shipping fee") - Math.abs(t.money(rows[0].row, "shipping fee seller discount"));
    const paid = sum(goods) + shipping;
    const cancelled = /cancel/i.test(t.text(rows[0].row, "order status"));
    const stated = Math.max(...rows.map(({ row }) => Math.abs(t.money(row, "order refund amount"))));
    const charged = Math.abs(t.money(rows[0].row, "order amount"));
    const tax = Math.abs(t.money(rows[0].row, "taxes"));
    const returned = rows.map(({ row }) => Math.min(1, (Number(t.text(row, "sku quantity of return")) || 0) / (Number(t.text(row, "quantity")) || 1)));
    const each = goods.map((g, i) => g + (i === 0 ? shipping : 0));
    // What went back to the buyer includes sales tax and leaves out TikTok's own coupon, so a whole refund is worth what the seller was paid.
    const whole = cancelled || (stated > 0 && stated >= (charged || paid));
    const items = goods.map((g, i) => Math.round(g * returned[i]));
    const came = sum(items);
    // What the buyer gets back for the returned items, with or without the shipping. The file doesn't say if shipping was taxed, so allow for both.
    const buyer = charged - tax - shipping;
    const fits = (post: Cents) => {
      const back = (came * buyer) / sum(goods);
      const both = [back * (1 + tax / buyer) + post, (back + post) * (1 + tax / (buyer + shipping))];
      return stated >= Math.min(...both) - 2 && stated <= Math.max(...both) + 2;
    };
    const post = came > 0 && buyer > 0 ? [0, shipping].find(fits) : undefined;
    // Otherwise go by the share of the order that was paid back. TikTok pays for its own coupons, so the seller gives that share of those back too.
    const net = Math.min(paid, charged > tax ? Math.round((stated * paid) / charged) : stated);
    // A returned item takes the refund first, and never more than was actually paid back.
    const [first, rest] = [split(Math.min(net, came), items), split(Math.max(0, net - came), each.map((e, i) => e - items[i]))];
    const refunds = whole ? each : post !== undefined ? items.map((v, i) => v + (i === 0 ? post : 0)) : first.map((f, i) => f + rest[i]);
    // Cancelled after New Year: the sale is on this year's form and the refund belongs to the next one.
    const undone = cancelled ? parseDate(t.text(rows[0].row, "cancelled time")) : null;
    const later = undone && undone.slice(0, 4) > date.slice(0, 4) ? undone : null;
    rows.forEach(({ row, line }, i) => {
      const parts: Parts = {};
      add(parts, "item", t.money(row, "sku subtotal before discount"));
      add(parts, "discount", -Math.abs(t.money(row, "sku seller discount")));
      if (i === 0) add(parts, "shipping", shipping);
      if (!later) add(parts, "refund", -refunds[i]);
      const common = {
        orderId,
        title: [t.text(row, "product name"), t.text(row, "variation")].filter((x) => x && x !== "Default").join(", ") || "TikTok Shop sale",
        sku: t.text(row, "seller sku"),
        memoTax: 0,
        memoShipping: 0,
        rawType: t.text(row, "order status") || "Order",
        row: line,
      };
      const identity = [orderId, t.text(row, "sku id"), t.text(row, "seller sku")].join("~");
      c.push({ ...common, identity, kind: "sale", date, qty: Number(t.text(row, "quantity")) || 1, parts, net: sum(Object.values(parts) as Cents[]) });
      if (later && refunds[i]) c.push({ ...common, identity: `${identity}~refund`, kind: "refund", date: later, qty: 0, parts: { refund: -refunds[i] }, net: -refunds[i] });
    });
  }
  const ids = [...orders.keys()];
  if (short) c.issue({ level: "error", code: "short-ids", message: `${short.toLocaleString("en-US")} row${short > 1 ? "s have an order number" : " has an order number"} that Excel shortened, so ${short > 1 ? "they aren’t" : "it isn’t"} in your totals. Download the file again and add it without opening it in Excel first.` });
  else if (ids.length > 3 && ids.every((x) => /^\d{16,}0$/.test(x))) c.issue({ level: "warn", code: "short-ids", message: "Excel seems to have rounded the order numbers in this file, which can merge two orders. Download it again and add it without opening it in Excel first." });
  if (orders.size) c.issue({ level: "warn", code: "no-fees", message: "TikTok’s orders file matches box 1a, but it has no fees or payouts in it. You’ll find them in Seller Center under Finances, Statements." });
  return c.done();
}

/* ---------- Shopify Payments transactions export ---------- */
export const matchShopify = (s: Sheet): Table | null => Table.find(s.rows, ["transaction date", "type", "order", "amount", "fee", "net", "payout status"]);

/** Shopify prints its own UTC offset, and its 1099-K uses UTC days. */
function utcDate(raw: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}) ?([+-]\d{2}):?(\d{2})$/.exec(raw);
  if (!m) return parseDate(raw);
  const at = new Date(`${m[1]}T${m[2]}${m[3]}:${m[4]}`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

export function parseShopify(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("shopify", sheet.file);
  const foreign = new Set<string>();
  let sales = 0;
  const vague = { n: 0, total: 0 };
  for (const { row, line } of t.body()) {
    const type = t.text(row, "type");
    const amount = t.maybeMoney(row, "amount");
    const net = t.maybeMoney(row, "net");
    if (!type || amount === null || net === null) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    const currency = t.text(row, "currency");
    if (currency && currency.toUpperCase() !== "USD") {
      foreign.add(currency);
      continue;
    }
    const raw = t.text(row, "transaction date");
    const date = utcDate(raw);
    if (!date) {
      c.badDate(line);
      continue;
    }
    const key = type.toLowerCase().replace(/[_-]+/g, " ");
    const parts: Parts = {};
    let kind: "sale" | "refund" | "cost" | "movement" | "other" = "other";
    const put = (bucket: Bucket) => {
      add(parts, bucket, amount);
      add(parts, "processing", -t.money(row, "fee"));
    };
    if (key === "charge") {
      kind = "sale";
      sales++;
      put("item");
    } else if (key.startsWith("refund")) {
      kind = "refund";
      put("refund");
    } else if (key.startsWith("chargeback") || key.startsWith("dispute")) {
      kind = "refund";
      put("dispute");
    } else if (key.includes("reserve")) {
      kind = "movement";
      put("hold");
    } else if (key.includes("payout")) {
      kind = "movement";
      put("payout");
    } else if (key === "bill payment" || key === "bill refund") {
      kind = "cost";
      put("subscription");
    } else if (key === "adjustment") {
      // The same word covers chargeback fees, credits and loan repayments, and a loan repayment isn't an expense.
      vague.n++;
      vague.total += net;
      add(parts, "unclassified", net);
    } else if (key.includes("adjustment") || key.includes("credit") || key === "marketplace sales tax") put("adjustment");
    else {
      c.unknownType(type);
      put("unclassified");
    }
    const orderId = t.text(row, "order");
    c.push({
      identity: [key, raw, orderId, t.text(row, "checkout"), amount].join("~"),
      kind,
      date,
      orderId,
      group: t.text(row, "checkout"),
      title: orderId ? `Order ${orderId}` : type,
      sku: "",
      qty: kind === "sale" ? 1 : 0,
      parts,
      net,
      memoTax: 0,
      memoShipping: 0,
      rawType: type,
      row: line,
    });
  }
  if (vague.n) c.issue({ level: "warn", code: "adjustment", message: `${vague.n.toLocaleString("en-US")} row${vague.n > 1 ? "s are" : " is"} marked “adjustment” (${formatCents(vague.total)} in all). Shopify uses that word for chargeback fees, credits and loan repayments, so we haven’t counted ${vague.n > 1 ? "them" : "it"} as income or a cost. A loan repayment isn’t an expense.` });
  if (sales) c.issue({ level: "warn", code: "tax-inside", message: "Shopify’s file doesn’t split out sales tax. If you collected any and sent it to your state, take that amount off yourself." });
  if (foreign.size) c.issue({ level: "error", code: "currency", message: `Some rows are in ${[...foreign].join(", ")}. Only US dollar reports, so those rows were left out.` });
  return c.done();
}

/* ---------- PayPal activity report ---------- */
export const matchPaypal = (s: Sheet): Table | null => Table.find(s.rows, ["date", "type", "status", "gross", "fee", "net", "transaction id"]);

/** Sorts PayPal's own type names (its T-codes) into what they mean for a seller. */
function paypalType(type: string): "withheld" | "hold" | "fee" | "bank" | "funding" | "dispute" | "undo" | "payment" | null {
  if (/withhold|tax hold/i.test(type)) return "withheld";
  if (/\b(hold|held|reserve|released?|blocked)\b/i.test(type)) return "hold";
  if (/\bfees?\b/i.test(type)) return "fee";
  if (/withdrawal|sweep|cancel+ed transfer/i.test(type)) return "bank";
  if (/deposit|transfer|funding/i.test(type)) return "funding";
  if (/chargeback|dispute/i.test(type)) return "dispute";
  if (/refund|revers/i.test(type)) return "undo";
  if (/payment|purchase|checkout/i.test(type)) return "payment";
  return null;
}
const SETTLED = /^(complete|refunded|partially refunded|reversed)/i;

export function parsePaypal(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("paypal", sheet.file);
  const foreign = new Set<string>();
  const free = { n: 0, total: 0 };
  // A refund only says which payment it undoes, so look at every payment first.
  const paid = new Map<string, { gross: Cents; free: boolean }>();
  for (const { row } of t.body()) {
    const gross = t.maybeMoney(row, "gross");
    if (gross === null || paypalType(t.text(row, "type")) !== "payment") continue;
    const id = t.text(row, "transaction id");
    // The fee only shows up once a payment completes, so a pending one says nothing about who sent it.
    const settled = !t.text(row, "status") || SETTLED.test(t.text(row, "status"));
    paid.set(id, { gross, free: !!paid.get(id)?.free || (settled && gross > 0 && t.money(row, "fee") === 0) });
  }
  for (const { row, line } of t.body()) {
    const type = t.text(row, "type");
    const gross = t.maybeMoney(row, "gross");
    const net = t.maybeMoney(row, "net");
    if (!type || gross === null || net === null) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    // Memo rows and cart items repeat money that another row already moved.
    if (/^memo$/i.test(t.text(row, "balance impact")) || /shopping cart item|authorization/i.test(type)) {
      c.skip("Notes that didn’t move money, like authorizations");
      continue;
    }
    const status = t.text(row, "status");
    if (status && !SETTLED.test(status)) {
      c.skip("Payments that hadn’t completed");
      continue;
    }
    const currency = t.text(row, "currency");
    if (currency && currency !== "USD") {
      foreign.add(currency);
      continue;
    }
    const date = parseDate(t.text(row, "date"));
    if (!date) {
      c.badDate(line);
      continue;
    }
    const fee = t.money(row, "fee");
    const parts: Parts = {};
    let kind: "sale" | "refund" | "cost" | "movement" | "other" = "other";
    const put = (bucket: Bucket) => {
      add(parts, bucket, gross);
      add(parts, "processing", fee);
    };
    const what = paypalType(type);
    const undoes = paid.get(t.text(row, "reference txn id"));
    if (what === "withheld") put("withholding");
    else if (what === "hold") {
      kind = "movement";
      put("hold");
    } else if (what === "fee") {
      kind = "cost";
      put("commission");
    } else if (what === "bank" || (what === "funding" && gross < 0 && /transfer/i.test(type))) {
      kind = "movement";
      put("payout");
    } else if (what === "funding") {
      kind = "movement";
      put("transfer");
    } else if (what === "undo" && undoes?.free) {
      // The payment was left out, so giving it back is too.
      c.skip("Payments with no PayPal fee, usually from friends and family");
      continue;
    } else if (what === "undo" && gross > 0 && (undoes ? undoes.gross < 0 : !/cancel/i.test(type))) {
      // Money coming back is for something the seller bought.
      put("purchase");
    } else if (what === "undo" || what === "dispute") {
      kind = "refund";
      put(/refund/i.test(type) ? "refund" : "dispute");
    } else if (what === "payment") {
      if (gross < 0) put("purchase");
      else if (fee === 0) {
        // PayPal charges for every goods-and-services payment, so a free one is personal.
        free.n++;
        free.total += gross;
        c.skip("Payments with no PayPal fee, usually from friends and family");
        continue;
      } else {
        kind = "sale";
        const shipping = Math.abs(t.money(row, "shipping and handling amount"));
        const tax = Math.abs(t.money(row, "sales tax"));
        add(parts, "item", gross - shipping - tax);
        add(parts, "shipping", shipping);
        add(parts, "sellerTax", tax);
        add(parts, "processing", fee);
      }
    } else {
      c.unknownType(type);
      put("unclassified");
    }
    c.push({
      identity: t.text(row, "transaction id") || [type, t.text(row, "date"), t.text(row, "time"), gross].join("~"),
      kind,
      date,
      // A refund points back at the payment it undoes.
      orderId: kind === "sale" ? t.text(row, "transaction id") : t.text(row, "reference txn id"),
      title: t.text(row, "item title") || type,
      sku: t.text(row, "item id"),
      qty: Number(t.text(row, "quantity")) || (kind === "sale" ? 1 : 0),
      parts,
      net,
      memoTax: 0,
      memoShipping: 0,
      rawType: type,
      row: line,
    });
  }
  c.out.leftOut = [...paid].filter(([, x]) => x.free).map(([id]) => id);
  if (free.n) c.issue({ level: "warn", code: "personal", message: `${free.n.toLocaleString("en-US")} payment${free.n > 1 ? "s" : ""} (${formatCents(free.total)}) had no PayPal fee. That’s how money from friends and family looks, and it isn’t on a 1099-K, so we left ${free.n > 1 ? "them" : "it"} out.` });
  if (foreign.size) c.issue({ level: "warn", code: "currency", message: `Payments in ${[...foreign].join(", ")} were left out. If PayPal changed that money into dollars, the dollar amount is under “Needs a look”.` });
  return c.done();
}
