import { parseDate } from "../dates";
import { cents, parseCents } from "../money";
import { Table } from "../table";
import type { Bucket, ParsedFile, Parts, Sheet } from "../types";
import { add, Collector } from "./shared";

export const matchEtsy = (s: Sheet): Table | null => Table.find(s.rows, ["date", "type", "title", "fees & taxes", "net"]);

function feeBucket(title: string): Bucket {
  // Fee titles carry the product name ("Transaction fee: Floral pattern"), so match the fee's own words first.
  if (/^(credit for )?transaction fee|^regulatory|^share & save|^currency conversion/i.test(title)) return "commission";
  if (/offsite ads|etsy ads|marketing/i.test(title)) return "ads";
  if (/processing fee/i.test(title)) return "processing";
  if (/listing fee|auto-?renew|renew/i.test(title)) return "listing";
  if (/etsy plus|subscription|^pattern\b/i.test(title)) return "subscription";
  if (/shipping label|postage/i.test(title)) return "label";
  return "commission";
}

export function parseEtsy(sheet: Sheet, t: Table): ParsedFile {
  const c = new Collector("etsy", sheet.file);
  const foreign = new Set<string>();
  for (const { row, line } of t.body()) {
    const type = t.text(row, "type");
    if (!type) {
      if (row.some((x) => x.trim())) c.skip("Report notes and blank rows");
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
    const title = t.text(row, "title");
    const info = t.text(row, "info");
    const orderId = /order #\s*(\d+)/i.exec(`${title} ${info}`)?.[1] ?? "";
    const stated = t.maybeMoney(row, "net");
    let net = stated ?? t.money(row, "amount") + t.money(row, "fees & taxes");
    const parts: Parts = {};
    let kind: "sale" | "refund" | "cost" | "movement" | "other" = "other";
    switch (type.toLowerCase()) {
      case "sale":
        kind = "sale";
        add(parts, "item", net);
        break;
      case "refund":
        kind = "refund";
        add(parts, "refund", net);
        break;
      case "tax":
      case "buyer fee":
        // Etsy's Sale line includes the buyer's sales tax; this line takes it back out.
        // Tax on the seller's own fees or ads has no order number.
        if (/buyer|retail delivery/i.test(title) || (/sales tax/i.test(title) && orderId)) {
          kind = net > 0 ? "refund" : "other";
          add(parts, net > 0 ? "refund" : "marketTaxOut", net);
        } else {
          kind = "cost";
          add(parts, "feeTax", net);
        }
        break;
      case "vat":
        kind = "cost";
        add(parts, "feeTax", net);
        break;
      case "fee":
        kind = "cost";
        add(parts, feeBucket(title), net);
        break;
      case "marketing":
        kind = "cost";
        add(parts, "ads", net);
        break;
      case "shipping":
      case "shipping label":
      case "postage":
        kind = "cost";
        add(parts, "label", net);
        break;
      case "deposit":
      case "disbursement": {
        kind = "movement";
        if (stated === null || stated === 0) {
          // The amount appears only in the title: "$412.09 sent to your bank account".
          const inTitle = parseCents(/\$\s?[\d,]+(?:\.\d+)?/.exec(title)?.[0]);
          if (inTitle === null) {
            c.issue({ level: "warn", code: "deposit-amount", message: `We couldn't read the deposit amount in "${title}".`, row: line });
            continue;
          }
          net = -Math.abs(inTitle);
        }
        add(parts, "payout", net);
        break;
      }
      case "payment":
        kind = "movement";
        add(parts, "transfer", net);
        break;
      case "reserve":
      case "hold":
        kind = "movement";
        add(parts, "hold", net);
        break;
      case "donation":
        add(parts, "charity", net);
        break;
      default:
        c.unknownType(type);
        add(parts, "unclassified", net);
    }
    c.push({
      identity: [type, date, title, info, cents(t.text(row, "amount")), cents(t.text(row, "fees & taxes")), net].join("~"),
      kind,
      date,
      orderId,
      title: title || type,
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
  const tax = new Map<string, number>();
  // The sale row only says "Payment for Order #…"; the product name is on its fee row.
  const names = new Map<string, string[]>();
  for (const x of c.out.txns) {
    const name = /^transaction fee: (.+)$/i.exec(x.title)?.[1];
    if (name && x.orderId && !/^shipping$/i.test(name)) names.set(x.orderId, [...(names.get(x.orderId) ?? []), name]);
  }
  for (const x of c.out.txns) {
    const list = names.get(x.orderId);
    if (list && (x.kind === "sale" || x.kind === "refund")) x.title = list.length > 1 ? `${list[0]} (+${list.length - 1} more)` : list[0];
  }
  for (const x of c.out.txns) if (x.parts.marketTaxOut && x.orderId) tax.set(x.orderId, (tax.get(x.orderId) ?? 0) - x.parts.marketTaxOut);
  for (const x of c.out.txns) if (x.kind === "sale" && tax.has(x.orderId)) x.taxInside = tax.get(x.orderId);
  if (foreign.size)
    c.issue({ level: "error", code: "currency", message: `This Etsy statement is in ${[...foreign].join(", ")}. Only US dollar statements, so those rows were left out.` });
  return c.done();
}
