import { parseDate } from "../dates";
import { sum } from "../money";
import { Table } from "../table";
import type { Bucket, ParsedFile, Parts, Sheet } from "../types";
import { add, Collector } from "./shared";

export const matchAmazon = (s: Sheet): Table | null => Table.find(s.rows, ["date/time", "type", "product sales", "selling fees", "total"]);

const TAXES = ["product sales tax", "shipping credits tax", "gift wrap credits tax", "giftwrap credits tax", "promotional rebates tax", "tax on regulatory fee"];
const GOODS = ["product sales", "regulatory fee"];
const SHIP = ["shipping credits", "gift wrap credits"];

function serviceBucket(description: string): Bucket {
  if (/advertis|sponsored/i.test(description)) return "ads";
  if (/subscription/i.test(description)) return "subscription";
  return "commission";
}

export function parseAmazon(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("amazon", sheet.file);
  for (const { row, line } of t.body()) {
    const type = t.text(row, "type");
    const net = t.maybeMoney(row, "total");
    if (net === null) {
      if (type && parseDate(t.text(row, "date/time"))) c.leftOut(line);
      else if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
      continue;
    }
    const date = parseDate(t.text(row, "date/time"));
    if (!date) {
      c.badDate(line);
      continue;
    }
    const col = (names: string[]) => sum(names.map((n) => t.money(row, n)));
    const description = t.text(row, "description");
    const parts: Parts = {};
    let kind: "sale" | "refund" | "cost" | "movement" | "other" = "other";
    const fees = () => {
      add(parts, "commission", col(["selling fees", "fba fees", "other transaction fees"]));
      add(parts, "adjustment", t.money(row, "other"));
    };
    const key = type.toLowerCase().replace(/_/g, " ");
    if (key === "order") {
      kind = "sale";
      add(parts, "item", col(GOODS));
      add(parts, "shipping", col(SHIP));
      add(parts, "discount", t.money(row, "promotional rebates"));
      add(parts, "marketTaxIn", col(TAXES));
      add(parts, "marketTaxOut", t.money(row, "marketplace withheld tax"));
      fees();
    } else if (key === "refund" || key.includes("chargeback") || key.includes("a-to-z") || key === "order retrocharge") {
      kind = "refund";
      add(parts, key === "refund" ? "refund" : "dispute", col([...GOODS, ...SHIP, "promotional rebates"]));
      add(parts, "marketTaxIn", col(TAXES));
      add(parts, "marketTaxOut", t.money(row, "marketplace withheld tax"));
      fees();
    } else if (key === "transfer") {
      kind = "movement";
      add(parts, "payout", net);
    } else if (key === "debt") {
      kind = "movement";
      add(parts, "transfer", net);
    } else if (key === "shipping services") {
      kind = "cost";
      add(parts, "label", net);
    } else if (key === "service fee") {
      kind = "cost";
      add(parts, serviceBucket(description), net);
    } else if (key.includes("fee") || key === "fba transaction fees") {
      kind = "cost";
      add(parts, "commission", net);
    } else if (key === "adjustment" || key === "safe-t reimbursement" || key === "liquidations" || key === "liquidations adjustments") {
      add(parts, "adjustment", net);
    } else {
      c.unknownType(type || "(blank)");
      add(parts, "unclassified", net);
    }
    c.push({
      // The settlement number is blank until the period closes, so it stays out of the identity.
      identity: [key, t.text(row, "date/time"), t.text(row, "order id"), t.text(row, "sku"), description, net].join("~"),
      kind,
      date,
      orderId: t.text(row, "order id"),
      title: description || type,
      sku: t.text(row, "sku"),
      qty: Number(t.text(row, "quantity")) || 0,
      parts,
      net,
      memoTax: 0,
      memoShipping: 0,
      rawType: type,
      row: line,
    });
  }
  return c.done();
}
