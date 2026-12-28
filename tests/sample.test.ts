import { describe, expect, it } from "vitest";
import { buildSampleShop, readSalesCsv, sum, type ParsedFile } from "../src";

const shop = buildSampleShop(2026, {});
const files = shop.files.map((f) => readSalesCsv(f.name, f.text)).filter((f): f is ParsedFile => !("unknown" in f));

describe("the sample shop", () => {
  it("recognises every file", () => expect(files.length).toBe(shop.files.length));
  it("accounts for every cent of every row", () => {
    for (const f of files) for (const t of f.txns) expect(sum(Object.values(t.parts) as number[])).toBe(t.net);
  });
  it.each(["ebay", "etsy", "mercari"] as const)("matches the known net for %s", (p) => {
    const net = files.filter((f) => f.platform === p).flatMap((f) => f.txns).filter((t) => t.kind !== "movement").reduce((n, t) => n + t.net, 0);
    expect(net).toBe(shop.truth[p].net);
  });
  it("gives a copy saved from Excel the same keys, so it isn't counted twice", () => {
    const text = shop.files[0].text;
    const short = text.replace(/\b\d{12}\b/g, (n) => Number(n).toExponential(5).replace(/\.?0+e/, "e").toUpperCase());
    expect(short).not.toBe(text);
    const keys = (t: string) => (readSalesCsv("ebay.csv", t) as ParsedFile).txns.map((x) => x.key);
    expect(keys(short)).toEqual(keys(text));
  });
  it("says when it doesn't know a file", () => expect(readSalesCsv("x.csv", "a,b\n1,2")).toEqual({ unknown: true }));
  it("points to the right report when given the wrong one", () => expect(readSalesCsv("orders.csv", "Sales Record Number,Buyer Username\n1,2")).toMatchObject({ unknown: true, hint: expect.stringContaining("Transaction report") }));
});
