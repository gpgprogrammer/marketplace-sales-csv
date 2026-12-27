export { decodeBytes, parseCsv } from "./csv";
export { parseDate } from "./dates";
export { formatCents, parseCents, sum, toDecimal, type Cents } from "./money";
export * from "./types";
export { ordersBySale, saleState, soldFor, type SaleState, type Share } from "./orders";
export { parseSheet } from "./platforms";
export { parseGeneric, type ColumnMap } from "./platforms/generic";
export { buildSampleShop, type SampleShop } from "./sample";

import { parseCsv } from "./csv";
import { parseSheet } from "./platforms";
import type { ParsedFile, ParseOptions } from "./types";

/** Reads one marketplace export. Returns `{ unknown: true }` if the layout isn't one we know. */
export const readSalesCsv = (name: string, text: string, options?: ParseOptions): ParsedFile | { unknown: true; hint?: string } => parseSheet({ file: name, rows: parseCsv(text) }, options);
