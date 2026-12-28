import { parseDate } from "../dates";
import { sum, type Cents } from "../money";
import { Table } from "../table";
import type { Bucket, ParsedFile, Parts, Sheet } from "../types";
import { add, Collector, sameId } from "./shared";

const REQUIRED = ["type", "net amount", "order number", "gross transaction amount"];
const FEES = ["final value fee - fixed", "final value fee - variable", "regulatory operating fee", "very high item not as described fee", "below standard performance fee", "international fee", "deposit processing fee"];

export const matchEbay = (s: Sheet): Table | null => Table.find(s.rows, REQUIRED);

function otherFeeBucket(description: string): Bucket {
  if (/promoted|advert|offsite ads|\bads?\b/i.test(description)) return "ads";
  if (/subscription/i.test(description)) return "subscription";
  if (/insertion|listing|subtitle|bold|gallery|reserve price|scheduled/i.test(description)) return "listing";
  return "commission";
}

export function parseEbay(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("ebay", sheet.file);
  const foreign = new Set<string>();
  // A multi-item order is one row with the money followed by one row per item with
  // the item prices and fees. Collect the item rows so they can be folded back in.
  const details = new Map<number, string[][]>();
  const folded = new Set<number>();
  const parents = new Map<string, number[]>();
  let converted = 0;
  const file = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  const typeAndOrder = (row: string[]) => `${t.text(row, "type")}|${t.text(row, "order number")}`;
  for (const { row, line } of t.body()) if (t.maybeMoney(row, "net amount") !== null) file(parents, typeAndOrder(row), line);
  let parent = -1;
  let parentKey = "";
  for (const { row, line } of t.body()) {
    const key = typeAndOrder(row);
    if (t.maybeMoney(row, "net amount") !== null) {
      parent = line;
      parentKey = key;
    } else if (t.text(row, "type")) {
      // In a file someone has sorted, the item rows can sit away from their order.
      const only = parents.get(key);
      const to = key === parentKey ? parent : only?.length === 1 ? only[0] : null;
      if (to === null) continue;
      file(details, to, row);
      folded.add(line);
    }
  }
  for (const { row, line } of t.body()) {
    const type = t.text(row, "type");
    if (!type) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    const currency = t.text(row, "payout currency") || t.text(row, "transaction currency");
    if (currency && currency !== "USD") {
      foreign.add(currency);
      continue;
    }
    const net = t.maybeMoney(row, "net amount");
    const items = details.get(line) ?? [];
    const all = [row, ...items];
    const names = all.map((r) => t.text(r, "item title")).filter(Boolean);
    const title = names.length > 1 ? `${names[0]} (+${names.length - 1} more)` : names[0] ?? "";
    if (net === null) {
      if (folded.has(line)) c.skip("Item lines, folded into their multi-item order");
      else c.leftOut(line);
      continue;
    }
    const date = parseDate(t.text(row, "transaction creation date"));
    if (!date) {
      c.badDate(line);
      continue;
    }
    const gross = t.money(row, "gross transaction amount");
    const description = t.text(row, "description");
    const orderId = t.text(row, "order number");
    const kindKey = type.toLowerCase();
    const parts: Parts = {};
    let kind: "sale" | "refund" | "cost" | "movement" | "other" = "other";
    const fees = () => {
      for (const r of all) {
        for (const f of FEES) add(parts, "commission", t.money(r, f));
        add(parts, "charity", t.money(r, "charity donation"));
      }
    };
    switch (kindKey) {
      case "order":
        kind = "sale";
        for (const r of all) {
          add(parts, "item", t.money(r, "item subtotal"));
          add(parts, "shipping", t.money(r, "shipping and handling", "postage and packaging"));
          add(parts, "sellerTax", t.money(r, "seller collected tax"));
        }
        fees();
        break;
      case "refund":
        kind = "refund";
        add(parts, "refund", gross);
        fees();
        break;
      case "claim":
      case "payment dispute":
        kind = "refund";
        add(parts, "dispute", gross);
        fees();
        break;
      case "shipping label":
        kind = "cost";
        add(parts, "label", net);
        break;
      case "other fee":
        kind = "cost";
        add(parts, otherFeeBucket(description), net);
        break;
      case "payout":
      case "secondary payout":
        kind = "movement";
        add(parts, "payout", net);
        break;
      case "charge":
      case "transfer":
        kind = "movement";
        add(parts, "transfer", net);
        break;
      case "hold":
      case "reserve":
        kind = "movement";
        add(parts, "hold", net);
        break;
      case "purchase":
        add(parts, "purchase", net);
        break;
      case "adjustment":
        add(parts, "adjustment", net);
        break;
      case "withheld tax":
        add(parts, "withholding", net);
        break;
      default:
        c.unknownType(type);
        add(parts, "unclassified", net);
    }
    let memoTax = kind === "sale" ? t.money(row, "ebay collected tax") : 0;
    const sold = t.text(row, "transaction currency");
    const stated = sum(Object.values(parts) as Cents[]);
    if (sold && sold !== "USD" && (kind === "sale" || kind === "refund") && stated && net / stated > 0) {
      // Sold on another country's eBay: the columns are in that currency, the net is in dollars.
      const rate = net / stated;
      for (const k of Object.keys(parts) as Bucket[]) parts[k] = Math.round(parts[k]! * rate);
      add(parts, "commission", net - sum(Object.values(parts) as Cents[]));
      memoTax = Math.round(memoTax * rate);
      converted++;
    }
    const payoutId = t.text(row, "payout id");
    c.push({
      identity: [kindKey, date, orderId, sameId(t.text(row, "transaction id")), sameId(t.text(row, "item id")), sameId(t.text(row, "reference id")), kindKey.includes("payout") ? sameId(payoutId) : "", net, gross, description].join("~"),
      kind,
      date,
      orderId,
      title: title || description || type,
      sku: t.text(row, "custom label"),
      qty: all.reduce((n, r) => n + (Number(t.text(r, "quantity")) || 0), 0) || (kind === "sale" ? 1 : 0),
      parts,
      net,
      memoTax,
      memoShipping: 0,
      rawType: type,
      row: line,
    });
  }
  const label = (name: string) => parseDate(sheet.rows.slice(0, t.headerRow).find((r) => (r[0] ?? "").trim().toLowerCase() === name)?.[1]);
  const from = label("start date");
  const to = label("end date");
  if (from && to) c.out.range = { from, to };
  if (converted) c.issue({ level: "info", code: "converted", message: `${converted} row${converted > 1 ? "s were" : " was"} sold in another currency. We used the rate eBay paid you at.` });
  if (foreign.size)
    c.issue({ level: "error", code: "currency", message: `This eBay report is in ${[...foreign].join(", ")}. Only US dollar reports are supported, so those rows were left out.` });
  return c.done();
}
