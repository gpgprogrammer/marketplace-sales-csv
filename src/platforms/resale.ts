import { parseDate } from "../dates";
import { formatCents, type Cents } from "../money";
import { Table } from "../table";
import type { ParsedFile, ParseOptions, Parts, Sheet } from "../types";
import { add, clock, Collector } from "./shared";

/* ---------- Poshmark sales report ---------- */
export const matchPoshmark = (s: Sheet): Table | null =>
  Table.find(s.rows, ["order date", "listing title", "order price", "your earnings"]) ?? Table.find(s.rows, ["order date", "listing title", "order price", "net earnings"]);

export function parsePoshmark(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("poshmark", sheet.file);
  let odd = 0;
  for (const { row, line } of t.body()) {
    const price = t.maybeMoney(row, "order price");
    const net = t.maybeMoney(row, "your earnings", "net earnings");
    const orderId = t.text(row, "order id");
    if (price === null || net === null || (!orderId && !t.text(row, "listing title"))) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    const date = parseDate(t.text(row, "order date"));
    if (!date) {
      c.badDate(line);
      continue;
    }
    const parts: Parts = {};
    add(parts, "item", price);
    // Poshmark has no refund rows. A sale that earned nothing went back to the buyer.
    if (net === 0 && price > 300) add(parts, "refund", -price);
    else {
      add(parts, "label", -Math.abs(t.money(row, "seller shipping discount")));
      add(parts, "label", -Math.abs(t.money(row, "upgraded shipping label fee")));
      add(parts, "label", -Math.abs(t.money(row, "packaging fee")));
      // Poshmark doesn't print its commission; it is whatever is left between price and earnings.
      const fee = price + (parts.label ?? 0) - net;
      add(parts, "commission", -fee);
      if (fee < 0 || (price > 0 && fee > Math.max(300, Math.round(price * 0.27)))) odd++;
    }
    c.push({
      // Earnings can change after a refund, so they stay out of the identity.
      identity: [orderId || `${date}~${price}`, t.text(row, "listing title"), t.text(row, "sku")].join("~"),
      kind: "sale",
      date,
      orderId,
      title: t.text(row, "listing title"),
      sku: t.text(row, "sku"),
      qty: 1,
      parts,
      net,
      memoTax: t.money(row, "sales tax (paid by buyer)"),
      memoShipping: 0,
      cost: t.maybeMoney(row, "cost price") || undefined,
      rawType: "Sale",
      row: line,
    });
  }
  if (odd) c.issue({ level: "info", code: "poshmark-fee", message: `${odd} Poshmark sale${odd > 1 ? "s have" : " has"} a fee outside the usual $2.95 or 20%. That is normal for bundles and promotions, but worth a glance.` });
  return c.done();
}

/* ---------- Mercari sales report ---------- */
export const matchMercari = (s: Sheet): Table | null => Table.find(s.rows, ["item id", "sold date", "order status", "item price", "net seller proceeds"]);

export function parseMercari(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("mercari", sheet.file);
  const waiting = new Map<string, { n: number; total: Cents }>();
  const undone = new Map<string, number>();
  for (const { row, line } of t.body()) {
    const id = t.text(row, "item id");
    const status = t.text(row, "order status").toLowerCase();
    if (/^totals?:?$/i.test(id) || /^report generated/i.test(id) || (!status && !t.text(row, "sold date"))) {
      if (row.some((x) => x.trim())) c.skip("Totals and report notes");
      continue;
    }
    const price = t.money(row, "item price");
    const buyerShip = t.money(row, "buyer shipping fee");
    const tax = t.money(row, "sales tax charged to buyer");
    const identity = [id, parseDate(t.text(row, "sold date")) ?? t.text(row, "sold date")].join("~");
    if (/cancel/.test(status)) {
      const when = parseDate(t.text(row, "canceled date", "cancelled date")) ?? parseDate(t.text(row, "sold date"));
      const n = (undone.get(identity) ?? 0) + 1;
      undone.set(identity, n);
      if (when) c.out.cancelled.push({ key: `mercari|${identity}|${n}`, date: when, item: price, shipping: buyerShip, tax });
      c.skip("Cancelled orders");
      continue;
    }
    if (!/^complete/.test(status)) {
      const name = t.text(row, "order status") || "blank";
      const w = waiting.get(name) ?? { n: 0, total: 0 };
      waiting.set(name, { n: w.n + 1, total: w.total + price });
      c.skip("Orders not marked Completed");
      continue;
    }
    const date = parseDate(t.text(row, "completed date")) ?? parseDate(t.text(row, "sold date"));
    if (!date) {
      c.badDate(line);
      continue;
    }
    const net = t.money(row, "net seller proceeds");
    const parts: Parts = {};
    add(parts, "item", price);
    add(parts, "label", -t.money(row, "seller shipping fee"));
    add(parts, "label", -t.money(row, "shipping adjustment fee"));
    add(parts, "commission", -t.money(row, "mercari selling fee"));
    add(parts, "commission", -t.money(row, "penalty fee"));
    add(parts, "processing", -t.money(row, "payment processing fee", "payment processing fee charged to seller"));
    c.push({
      identity,
      kind: "sale",
      date,
      orderId: id,
      title: t.text(row, "item title"),
      sku: "",
      qty: 1,
      parts,
      net,
      memoTax: tax,
      memoShipping: buyerShip,
      rawType: "Completed",
      row: line,
    });
  }
  for (const [name, w] of waiting)
    c.issue({ level: "warn", code: "not-complete", message: `${w.n} order${w.n > 1 ? "s are" : " is"} marked "${name}" (${formatCents(w.total)}), not Completed, so ${w.n > 1 ? "they aren't" : "it isn't"} counted. If Mercari has paid you for ${w.n > 1 ? "them" : "it"}, download a fresh report.` });
  return c.done();
}

/* ---------- Depop sales download ---------- */
export const matchDepop = (s: Sheet): Table | null => Table.find(s.rows, ["date of sale", "item price", "depop fee"]);

/**
 * Depop's own refund arithmetic shows two kinds of order: with a Depop label the
 * buyer's shipping money goes to the carrier and never reaches the seller; when
 * the seller ships it themselves it does. The file has no column for this.
 */
export function parseDepop(sheet: Sheet, t: Table, options: ParseOptions = {}): ParsedFile {
  const c = new Collector("depop", sheet.file);
  for (const { row, line } of t.body()) {
    const price = t.maybeMoney(row, "item price");
    if (price === null) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    const date = parseDate(t.text(row, "date of sale"));
    if (!date) {
      c.badDate(line);
      continue;
    }
    const parts: Parts = {};
    add(parts, "item", price);
    const buyerShip = t.money(row, "buyer shipping cost");
    const usps = Math.abs(t.money(row, "usps cost"));
    const fee = Math.abs(t.money(row, "depop fee"));
    const pay = Math.abs(t.money(row, "depop payments fee"));
    const boost = Math.abs(t.money(row, "boosting fee"));
    const back = Math.abs(t.money(row, "refunded to buyer amount")) - Math.abs(t.money(row, "fees refunded to seller"));
    const earned = price - usps - fee - pay - boost;
    // On refunded orders the amounts say which kind it was; otherwise use the seller's answer.
    const own = back > 0 && buyerShip > 0 && back === earned + buyerShip ? true : back > 0 && back === earned ? false : !!options.depopOwnShipping;
    const kept = own ? buyerShip : 0;
    add(parts, "shipping", kept);
    add(parts, "label", -usps);
    add(parts, "commission", -fee);
    add(parts, "processing", -pay);
    add(parts, "ads", -boost);
    if (back > 0 && back === earned + kept) {
      // Fully reversed: the sale comes back out and every fee is returned.
      add(parts, "refund", -(price + kept));
      add(parts, "label", usps);
      add(parts, "commission", fee);
      add(parts, "processing", pay);
      add(parts, "ads", boost);
    } else add(parts, "refund", -back);
    const net = Object.values(parts).reduce((a, b) => a + (b ?? 0), 0);
    c.push({
      identity: [date, clock(t.text(row, "time of sale")), t.text(row, "buyer").length, t.text(row, "description").slice(0, 80), price, buyerShip].join("~"),
      kind: "sale",
      date,
      orderId: "",
      title: t.text(row, "description").split("\n")[0].slice(0, 120) || t.text(row, "brand") || "Depop sale",
      sku: "",
      qty: 1,
      parts,
      net,
      memoTax: t.money(row, "us sales tax"),
      memoShipping: own ? 0 : buyerShip,
      rawType: "Sale",
      row: line,
    });
  }
  c.issue({ level: "info", code: "depop-net", message: "Depop's file has no payout column, so what you earned is worked out from its price and fee columns." });
  return c.done();
}

/* ---------- Whatnot weekly / ledger report ---------- */
export const matchWhatnot = (s: Sheet): Table | null => Table.find(s.rows, ["transaction type", "transaction amount", "original item price", "commission fee"]);

export function parseWhatnot(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("whatnot", sheet.file);
  const foreign = new Set<string>();
  for (const { row, line } of t.body()) {
    const currency = t.text(row, "transaction currency");
    if (currency && currency !== "USD") {
      foreign.add(currency);
      continue;
    }
    const type = t.text(row, "transaction type");
    const net = t.maybeMoney(row, "transaction amount");
    if (!type || net === null) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    const when = t.text(row, "transaction completed at utc") || t.text(row, "order placed at utc");
    const date = parseDate(when);
    if (!date) {
      c.badDate(line);
      continue;
    }
    const key = type.toUpperCase().replace(/\s+/g, "_");
    const parts: Parts = {};
    let kind: "sale" | "refund" | "cost" | "movement" | "other" = "other";
    let memoShipping = 0;
    if (key === "ORDER_EARNINGS" || key === "SALES" || key === "SALE") {
      kind = "sale";
      const original = t.maybeMoney(row, "original item price");
      const after = t.maybeMoney(row, "post coupon price");
      const sold = after ?? (original ?? 0) - Math.abs(t.money(row, "coupon cost"));
      add(parts, "item", original ?? sold);
      add(parts, "discount", sold - (original ?? sold));
      add(parts, "commission", -Math.abs(t.money(row, "commission fee")));
      add(parts, "processing", -Math.abs(t.money(row, "payment processing fee")));
      add(parts, "feeTax", -Math.abs(t.money(row, "tax on commission fee", "tax on commission")));
      add(parts, "feeTax", -Math.abs(t.money(row, "tax on payment processing fee")));
      add(parts, "label", -Math.abs(t.money(row, "shipping fee", "seller shipping charge")));
      const buyerPaid = t.maybeMoney(row, "buyer paid");
      if (buyerPaid !== null && buyerPaid > sold) memoShipping = buyerPaid - sold;
    } else if (key.includes("REFUND") || key.includes("CHARGEBACK") || key.includes("DISPUTE")) {
      kind = "refund";
      add(parts, key.includes("REFUND") ? "refund" : "dispute", net);
    } else if (key === "TIP" || key === "TIPS") {
      kind = "sale";
      add(parts, "item", net);
    } else if (key.includes("PAYOUT") || key.includes("WITHDRAW") || key.includes("CASHOUT")) {
      kind = "movement";
      add(parts, "payout", net);
    } else if (key.includes("GIVEAWAY") || key.includes("PROMO")) {
      kind = "cost";
      add(parts, "ads", net);
    } else if (key.includes("SHIP") || key.includes("LABEL")) {
      kind = "cost";
      add(parts, "label", net);
    } else if (key.includes("ADJUST") || key.includes("CREDIT") || key.includes("BONUS")) {
      add(parts, "adjustment", net);
    } else {
      c.unknownType(type);
      add(parts, "unclassified", net);
    }
    c.push({
      identity: t.text(row, "ledger transaction id") ? [t.text(row, "ledger transaction id"), key].join("~") : [key, t.text(row, "order id"), t.text(row, "listing title"), when, net].join("~"),
      utcHour: Number(/[ T](\d{1,2}):\d{2}/.exec(when)?.[1] ?? 12),
      kind,
      date,
      orderId: t.text(row, "order id"),
      title: t.text(row, "listing title") || t.text(row, "transaction message") || type,
      sku: t.text(row, "sku"),
      qty: Number(t.text(row, "quantity sold")) || (kind === "sale" ? 1 : 0),
      parts,
      net,
      memoTax: 0,
      memoShipping,
      cost: kind === "sale" ? t.maybeMoney(row, "cost of goods") || undefined : undefined,
      rawType: type,
      row: line,
    });
  }
  if (foreign.size)
    c.issue({ level: "error", code: "currency", message: `This Whatnot report is in ${[...foreign].join(", ")}. Only US dollar reports, so those rows were left out.` });
  return c.done();
}

/* ---------- Whatnot ledger: every balance movement, but sales only after fees ---------- */
export const matchWhatnotLedger = (s: Sheet): Table | null => Table.find(s.rows, ["created date", "amount", "message", "status", "transaction type"]);

export function parseWhatnotLedger(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("whatnot", sheet.file);
  for (const { row, line } of t.body()) {
    const type = t.text(row, "transaction type").toUpperCase();
    const net = t.maybeMoney(row, "amount");
    if (!type || net === null) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    const status = t.text(row, "status").toUpperCase();
    if (status && !/^COMPLETE/.test(status)) {
      c.skip("Rows that hadn't completed");
      continue;
    }
    const date = parseDate(t.text(row, "completed date")) ?? parseDate(t.text(row, "created date"));
    if (!date) {
      c.badDate(line);
      continue;
    }
    const message = t.text(row, "message");
    const orderId = t.text(row, "order id");
    const parts: Parts = {};
    let kind: "sale" | "refund" | "cost" | "movement" | "other" = "other";
    let netOnly = false;
    if (type.startsWith("SALE") && net >= 0) {
      kind = "sale";
      netOnly = true;
      add(parts, "item", net);
    } else if (type.startsWith("TIP")) {
      kind = "sale";
      add(parts, "item", net);
    } else if (type.includes("PAYOUT")) {
      kind = "movement";
      add(parts, "payout", net);
    } else if (/order refund shipping|shipping adjustment|giveaway order|postage|label/i.test(message)) {
      kind = "cost";
      add(parts, "label", net);
    } else if (/refund|reversal of sale/i.test(message)) {
      kind = "refund";
      add(parts, "refund", net);
    } else if (/boost|promot/i.test(message)) {
      kind = "cost";
      add(parts, "ads", net);
    } else if (/chargeback|dispute/i.test(message)) {
      kind = "refund";
      add(parts, "dispute", net);
    } else if (type === "ADJUSTMENT" || type.startsWith("SALE")) add(parts, "adjustment", net);
    else {
      c.unknownType(type);
      add(parts, "unclassified", net);
    }
    c.push({
      identity: ["ledger", type, orderId, t.text(row, "listing id"), date, t.text(row, "created date"), net, message].join("~"),
      kind,
      date,
      orderId,
      title: message.replace(/^Earnings for selling an? /i, "") || type,
      sku: "",
      qty: kind === "sale" ? 1 : 0,
      parts,
      net,
      memoTax: 0,
      memoShipping: 0,
      netOnly: netOnly || undefined,
      rawType: type,
      row: line,
    });
  }
  return c.done();
}
