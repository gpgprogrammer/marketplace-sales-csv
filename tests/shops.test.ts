import { describe, expect, it } from "vitest";
import { readSalesCsv, type ParsedFile } from "../src";

const read = (head: string, ...rows: string[]) => {
  const f = readSalesCsv("f.csv", [head, ...rows].join("\n"));
  if ("unknown" in f) throw new Error("not recognised");
  return f as ParsedFile;
};
const total = (f: ParsedFile, part: string) => f.txns.reduce((n, t) => n + ((t.parts as Record<string, number>)[part] ?? 0), 0);

describe("Shopify Payments", () => {
  const head = "Transaction Date,Type,Order,Payout Status,Amount,Fee,Net,Checkout,Currency";
  it("splits fees out and leaves adjustments for the seller to place", () => {
    const f = read(head, "2026-05-01 12:00:00 -0500,charge,#1,paid,100.00,3.20,96.80,#a,USD", "2026-05-02 12:00:00 -0500,adjustment,,paid,-30.00,0.00,-30.00,,USD");
    expect([total(f, "item"), total(f, "processing"), total(f, "unclassified")]).toEqual([10_000, -320, -3_000]);
    expect(f.issues.map((i) => i.code)).toContain("adjustment");
  });
  it("uses the UTC date", () => {
    expect(read(head, "2026-12-31 20:00:00 -0500,charge,#1,paid,100.00,3.20,96.80,#a,USD").txns[0].date).toBe("2027-01-01");
  });
});

describe("PayPal", () => {
  const head = "Date,Time,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID,Reference Txn ID";
  it("tells bounced transfers, withholding and holds apart", () => {
    const f = read(head,
      "05/01/2026,10:00:00,,Website Payment,Completed,USD,100.00,-3.98,96.02,S1,",
      "05/02/2026,10:00:00,,General Withdrawal,Completed,USD,-50.00,0.00,-50.00,W1,",
      "05/03/2026,10:00:00,,Reversal of ACH withdrawal transaction,Completed,USD,50.00,0.00,50.00,W2,W1",
      "05/04/2026,10:00:00,,Tax withholding to IRS,Completed,USD,-24.00,0.00,-24.00,T1,",
      "05/05/2026,10:00:00,,Payment Hold,Completed,USD,-10.00,0.00,-10.00,H1,");
    expect([total(f, "payout"), total(f, "withholding"), total(f, "hold"), total(f, "refund")]).toEqual([0, -2_400, -1_000, 0]);
  });
});

describe("a PayPal refund after a payment that was pending", () => {
  it("is still a refund", () => {
    const f = read("Date,Time,Name,Type,Status,Currency,Gross,Fee,Net,Transaction ID,Reference Txn ID",
      "05/03/2026,10:00:00,,Payment Refund,Completed,USD,-100.00,0.00,-100.00,R1,S1",
      "05/02/2026,10:00:00,,Website Payment,Completed,USD,100.00,-3.98,96.02,S1,",
      "05/01/2026,10:00:00,,Website Payment,Pending,USD,100.00,0.00,100.00,S1,");
    expect(total(f, "refund")).toBe(-10_000);
  });
});

describe("TikTok Shop", () => {
  const head = "Order ID,Order Status,SKU ID,Seller SKU,Product Name,Quantity,Sku Quantity of return,SKU Subtotal Before Discount,SKU Platform Discount,SKU Seller Discount,Original Shipping Fee,Shipping Fee Seller Discount,Taxes,Order Amount,Order Refund Amount,Paid Time,Cancelled Time";
  it("counts an order's shipping once and refunds the item that came back", () => {
    const f = read(head,
      "576000000000000001,Completed,1,a,Mug,1,0,20.00,0,0,5.00,0,0,55.00,30.00,03/02/2026 1:05:00 PM,",
      "576000000000000001,Completed,2,b,Plate,1,1,30.00,0,0,5.00,0,0,55.00,30.00,03/02/2026 1:05:00 PM,");
    expect(total(f, "shipping")).toBe(500);
    expect(f.txns.map((t) => t.parts.refund ?? 0)).toEqual([0, -3_000]);
  });
  it("gives a returned item its full price when TikTok paid for the coupon", () => {
    const f = read(head,
      "576000000000000001,Completed,1,a,Mug,1,1,50.00,5.00,0,0,0,0,90.00,45.00,03/02/2026 1:05:00 PM,",
      "576000000000000001,Completed,2,b,Plate,1,0,50.00,5.00,0,0,0,0,90.00,45.00,03/02/2026 1:05:00 PM,");
    expect(f.txns.map((t) => t.parts.refund ?? 0)).toEqual([-5_000, 0]);
  });
});
