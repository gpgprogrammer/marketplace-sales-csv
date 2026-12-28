import type { Table } from "../table";
import type { ParsedFile, ParseOptions, PlatformId, Sheet } from "../types";
import { matchAmazon, parseAmazon } from "./amazon";
import { matchEbay, parseEbay } from "./ebay";
import { matchEtsy, parseEtsy } from "./etsy";
import { matchDepop, matchMercari, matchPoshmark, matchWhatnot, matchWhatnotLedger, parseDepop, parseMercari, parsePoshmark, parseWhatnot, parseWhatnotLedger } from "./resale";
import { matchPaypal, matchShopify, matchTiktok, parsePaypal, parseShopify, parseTiktok } from "./shops";

const PARSERS: Array<{ id: PlatformId; match: (s: Sheet) => Table | null; parse: (s: Sheet, t: Table, o?: ParseOptions) => ParsedFile }> = [
  { id: "ebay", match: matchEbay, parse: parseEbay },
  { id: "amazon", match: matchAmazon, parse: parseAmazon },
  { id: "whatnot", match: matchWhatnot, parse: parseWhatnot },
  { id: "whatnot", match: matchWhatnotLedger, parse: parseWhatnotLedger },
  { id: "mercari", match: matchMercari, parse: parseMercari },
  { id: "poshmark", match: matchPoshmark, parse: parsePoshmark },
  { id: "depop", match: matchDepop, parse: parseDepop },
  { id: "etsy", match: matchEtsy, parse: parseEtsy },
  { id: "tiktok", match: matchTiktok, parse: parseTiktok },
  { id: "shopify", match: matchShopify, parse: parseShopify },
  { id: "paypal", match: matchPaypal, parse: parsePaypal },
];

/** Files sellers often grab by mistake, with where to find the right one. */
const LOOKALIKES: Array<{ test: (h: Set<string>) => boolean; message: string; list?: true }> = [
  { test: (h) => h.has("sales record number") && h.has("buyer username"), message: "This is eBay's Orders report. It has no fees or payouts. Download the Transaction report instead: Seller Hub, Payments, Reports." },
  { test: (h) => h.has("sale date") && h.has("order id") && h.has("card processing fees"), message: "This is Etsy's Sold Orders file. It leaves out ads, listing fees and deposits. Download the monthly statement CSVs instead: Shop Manager, Finances, Monthly statements." },
  { test: (h) => h.has("payment id") && h.has("gross amount") && h.has("posted gross"), message: "This is Etsy's Payments Sales file. Etsy says its Gross column adds up to your form, but it has no ads, listing fees or deposits. Use the monthly statement CSVs as well: Shop Manager, Finances, Monthly statements.", list: true },
  { test: (h) => h.has("settlement - id") || h.has("settlement-id"), message: "This is Amazon's settlement flat file. Download the Transaction report instead: Payments, Reports Repository, Transaction." },
];

export function parseSheet(sheet: Sheet, options: ParseOptions = {}): ParsedFile | { unknown: true; hint?: string; list?: true } {
  for (const p of PARSERS) {
    const table = p.match(sheet);
    if (table) return p.parse(sheet, table, options);
  }
  for (const row of sheet.rows.slice(0, 40)) {
    const set = new Set(row.map((x) => x.replace(/^\ufeff/, "").trim().toLowerCase()));
    const hit = LOOKALIKES.find((l) => l.test(set));
    if (hit) return { unknown: true, hint: hit.message, ...(hit.list && { list: hit.list }) };
  }
  return { unknown: true };
}
