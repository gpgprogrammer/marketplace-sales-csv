import type { Cents } from "./money";

export type PlatformId = "ebay" | "etsy" | "poshmark" | "mercari" | "depop" | "whatnot" | "amazon" | "tiktok" | "shopify" | "paypal" | "generic";

/**
 * Where a cent went. Every row's parts must add up to its effect on the
 * marketplace balance, so nothing can be counted twice or disappear.
 */
export type Bucket =
  | "item"
  | "shipping"
  | "sellerTax"
  | "marketTaxIn"
  | "marketTaxOut"
  | "discount"
  | "refund"
  | "dispute"
  | "commission"
  | "processing"
  | "listing"
  | "subscription"
  | "ads"
  | "label"
  | "feeTax"
  | "charity"
  | "adjustment"
  | "purchase"
  | "withholding"
  | "payout"
  | "transfer"
  | "hold"
  | "unclassified";

export type Parts = Partial<Record<Bucket, Cents>>;

export interface Txn {
  key: string;
  platform: PlatformId;
  kind: "sale" | "refund" | "cost" | "movement" | "other";
  date: string;
  orderId: string;
  /** Tells apart two shops that use the same order numbers. */
  group?: string;
  title: string;
  sku: string;
  qty: number;
  parts: Parts;
  /** Effect on the marketplace balance as the report states it. */
  net: Cents;
  /** Tax the marketplace collected from the buyer and sent to the state. Never part of the balance here. */
  memoTax: Cents;
  /** Shipping the buyer paid that never reached the seller's balance. */
  memoShipping: Cents;
  /** Etsy only: sales tax sitting inside the sale amount, taken out by a separate row. */
  taxInside?: Cents;
  /** The report gives this sale after fees only, so its gross isn't known. */
  netOnly?: boolean;
  /** What the seller paid for the item, when the report carries it. */
  cost?: Cents;
  /** Whatnot's orders report is in UTC; the hour shows which sales may belong to the day before. */
  utcHour?: number;
  rawType: string;
  file: string;
  row: number;
}

export type IssueLevel = "error" | "warn" | "info";
export interface Issue {
  level: IssueLevel;
  code: string;
  message: string;
  file?: string;
  row?: number;
}

export interface ParsedFile {
  platform: PlatformId;
  file: string;
  txns: Txn[];
  issues: Issue[];
  /** Rows deliberately left out, with the reason and how many. */
  skipped: Record<string, number>;
  /** Cancelled orders, kept apart because some 1099-K forms still count them. */
  cancelled: Array<{ key: string; date: string; item: Cents; shipping: Cents; tax: Cents }>;
  /** Payments we left out, so a refund of one in another file is left out too. */
  leftOut?: string[];
  /** Date range the report says it covers, when it says so. */
  range?: { from: string; to: string };
  /** When the file was saved, to tell the newer of two downloads. */
  savedAt?: number;
}

export interface ParseOptions {
  /** Depop's file doesn't say who bought the label, so we ask. */
  depopOwnShipping?: boolean;
}

export interface Sheet {
  file: string;
  rows: string[][];
}
