/**
 * A made-up reseller, written out in the exact layout of each marketplace's
 * real export. Used by the "try it with sample files" button and by the tests.
 * No real seller or buyer appears here.
 */
import { csvCell } from "./csv";
import { toDecimal, type Cents } from "./money";

export interface SampleFile {
  name: string;
  text: string;
}
export interface SampleShop {
  files: SampleFile[];
  /** What this shop's 1099-K forms say. */
  forms: { ebay: Cents; etsy: Cents; mercari: Cents };
  etsyMonthly: Cents[];
  /** What each fully refunded eBay order sold for, oldest first. */
  ebayBack: Cents[];
  truth: Record<"ebay" | "etsy" | "mercari", { gross: Cents; net: Cents; payouts: Cents }>;
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const THRIFT = ["Levi's 501 jeans, 32x30", "Pyrex Butterprint casserole", "Patagonia fleece, women's M", "Vintage Casio watch", "Coach leather crossbody", "Nintendo DS Lite, tested", "Pendleton wool shirt, L", "Le Creuset skillet, 9 in", "Doc Martens boots, US 8", "Sony Walkman WM-FX101", "Carhartt chore coat, XL", "Fiestaware pitcher, teal", "Lego Technic lot, 2 lb", "Ray-Ban Wayfarer frames", "Hobonichi planner cover", "Brooks running shoes, 9.5"];
const HANDMADE = ["Linen tea towel, block printed", "Stoneware mug, speckled", "Walnut ring dish", "Quilted coaster set of 4", "Beeswax candle, large", "Botanical print, 8x10", "Knit baby hat", "Leather key fob"];
const SECOND = ["Lululemon Align leggings, 6", "Funko Pop, boxed", "Kindle Paperwhite, 10th gen", "Nike Dunk Low, men's 10", "Anthropologie maxi dress, S", "Hydro Flask, 32 oz", "Sephora bundle, unopened", "Madewell denim jacket, M"];

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const days = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function buildSampleShop(year = 2026, options: { dropEtsyMonth?: number } = { dropEtsyMonth: 8 }): SampleShop {
  const r = rng(20260131);
  const between = (lo: number, hi: number) => Math.round(lo + r() * (hi - lo));
  const choose = <T,>(list: T[]): T => list[Math.floor(r() * list.length)];
  const files: SampleFile[] = [];
  const truth = { ebay: { gross: 0, net: 0, payouts: 0 }, etsy: { gross: 0, net: 0, payouts: 0 }, mercari: { gross: 0, net: 0, payouts: 0 } };

  /* eBay: one Transaction report for the year, newest first. */
  const H = ["Transaction creation date", "Type", "Order number", "Legacy order ID", "Buyer username", "Buyer name", "Ship to city", "Ship to province/region/state", "Ship to zip", "Ship to country", "Net amount", "Payout currency", "Payout date", "Payout ID", "Payout method", "Payout status", "Reason for hold", "Item ID", "Transaction ID", "Item title", "Custom label", "Quantity", "Item subtotal", "Shipping and handling", "Seller collected tax", "eBay collected tax", "Final Value Fee - fixed", "Final Value Fee - variable", "Regulatory operating fee", 'Very high "item not as described" fee', "Below standard performance fee", "International fee", "Charity donation", "Deposit processing fee", "Gross transaction amount", "Transaction currency", "Exchange rate", "Reference ID", "Description"];
  const ebay: string[][] = [];
  const ebayBack: Cents[] = [];
  const line = (o: Record<string, string>) => ebay.push(H.map((h) => o[h] ?? "--"));
  const d = (m: number, day: number) => `${MON[m - 1]} ${day}, ${year}`;
  let serial = 1000;
  for (let m = 1; m <= 12; m++) {
    let balance = 0;
    const n = between(14, 24) + (m >= 11 ? 8 : 0);
    const last = days(year, m);
    for (let i = 0; i < n; i++) {
      const day = Math.min(last - 2, 1 + Math.floor((i * (last - 2)) / n));
      const item = between(14, 130) * 100 - 1;
      const ship = r() < 0.6 ? between(499, 1299) : 0;
      const tax = Math.round((item + ship) * 0.0725);
      const variable = -Math.round((item + ship + tax) * 0.136);
      const fixed = -40;
      const gross = item + ship;
      const net = gross + variable + fixed;
      const order = `12-${String(++serial).padStart(5, "0")}-${between(10000, 99999)}`;
      const title = choose(THRIFT);
      line({ "Transaction creation date": d(m, day), Type: "Order", "Order number": order, "Net amount": toDecimal(net), "Payout currency": "USD", "Item ID": String(385000000000 + serial), "Transaction ID": String(10000000 + serial), "Item title": title, "Custom label": `BIN-${between(1, 40)}`, Quantity: "1", "Item subtotal": toDecimal(item), "Shipping and handling": ship ? toDecimal(ship) : "0", "eBay collected tax": toDecimal(tax), "Final Value Fee - fixed": toDecimal(fixed), "Final Value Fee - variable": toDecimal(variable), "Gross transaction amount": toDecimal(gross), "Transaction currency": "USD" });
      truth.ebay.gross += gross;
      balance += net;
      const label = -between(420, 1180);
      line({ "Transaction creation date": d(m, day), Type: "Shipping label", "Order number": order, "Net amount": toDecimal(label), "Payout currency": "USD", "Gross transaction amount": toDecimal(label), "Transaction currency": "USD", "Reference ID": `9400${serial}`, Description: "USPS Ground Advantage" });
      balance += label;
      if (r() < 0.3) {
        const promo = -Math.round(item * 0.05);
        line({ "Transaction creation date": d(m, day), Type: "Other fee", "Order number": order, "Net amount": toDecimal(promo), "Payout currency": "USD", "Gross transaction amount": toDecimal(promo), "Transaction currency": "USD", "Reference ID": `F${serial}`, Description: "Promoted Listings - General fee" });
        balance += promo;
      }
      if (r() < 0.05) {
        const back = Math.round(-variable * 0.98);
        line({ "Transaction creation date": d(m, Math.min(last, day + 1)), Type: "Refund", "Order number": order, "Net amount": toDecimal(-gross + back), "Payout currency": "USD", "Item ID": String(385000000000 + serial), "Item title": title, "Final Value Fee - variable": toDecimal(back), "Gross transaction amount": toDecimal(-gross), "Transaction currency": "USD", "Reference ID": `R${serial}` });
        balance += -gross + back;
        ebayBack.push(gross);
      }
    }
    line({ "Transaction creation date": d(m, 2), Type: "Other fee", "Net amount": "-27.95", "Payout currency": "USD", "Gross transaction amount": "-27.95", "Transaction currency": "USD", "Reference ID": `S${m}`, Description: "Store subscription fee" });
    balance -= 2795;
    truth.ebay.net += balance;
    // December's last sales are still in the balance on New Year's Eve.
    const paid = m === 12 ? balance - 21840 : balance;
    line({ "Transaction creation date": d(m, last), Type: "Payout", "Net amount": toDecimal(-paid), "Payout currency": "USD", "Payout date": d(m, last), "Payout ID": String(66000000 + m), "Payout method": "Checking x0000", "Payout status": "Funds sent", "Gross transaction amount": toDecimal(-paid), "Transaction currency": "USD" });
    truth.ebay.payouts += paid;
  }
  const pre = ["--,--,--,--,--,--,--,--,--,--,--,--,--", '"Notes"', '"Gross transaction amount: The total payment for a transaction"', '"All fee amounts shown include taxes."', '""', '"Transaction report"', '"This report includes transaction type","order, refund, shipping label, other fee, payout"', '"Seller","sample_shop"', `"Start date","Jan 1, ${year}"`, `"End date","Dec 31, ${year}"`];
  files.push({ name: `Transaction_sample_shop_${year}.csv`, text: "\ufeff" + [...pre, H.map(csvCell).join(","), ...ebay.reverse().map((x) => x.map((v) => (/^-?\d+(\.\d+)?$/.test(v) || v === "--" ? v : csvCell(v))).join(","))].join("\n") });

  /* Etsy: twelve monthly statements. */
  const etsyMonthly: Cents[] = [];
  const usd = (v: Cents) => (v < 0 ? `-$${toDecimal(-v)}` : `$${toDecimal(v)}`);
  for (let m = 1; m <= 12; m++) {
    const rows: string[] = [];
    let monthGross = 0;
    let balance = 0;
    const push = (day: number, type: string, title: string, info: string, amount: string, fee: string, net: string) => rows.push([`"${FULL[m - 1]} ${day}, ${year}"`, type, `"${title}"`, info ? `"${info}"` : "", "USD", amount, fee, net, "--", "", ""].join(","));
    const n = between(9, 16) + (m >= 11 ? 9 : 0);
    const last = days(year, m);
    for (let i = 0; i < n; i++) {
      const day = Math.min(last - 1, 1 + Math.floor((i * last) / n));
      const id = 3900000000 + ++serial;
      const price = between(16, 74) * 100;
      const tax = r() < 0.7 ? Math.round(price * 0.07) : 0;
      const total = price + tax;
      push(day, "Sale", `Payment for Order #${id}`, "", usd(total), "--", usd(total));
      if (tax) push(day, "Tax", "Sales tax paid by buyer", `Order #${id}`, "--", usd(-tax), usd(-tax));
      const tf = -Math.round(price * 0.065);
      const pf = -(Math.round(total * 0.03) + 25);
      push(day, "Fee", `Transaction fee: ${choose(HANDMADE)}`, `Order #${id}`, "--", usd(tf), usd(tf));
      push(day, "Fee", "Processing fee", `Order #${id}`, "--", usd(pf), usd(pf));
      push(day, "Fee", "Listing fee", `Listing #${1600000000 + serial}`, "--", "-$0.20", "-$0.20");
      balance += price + tf + pf - 20;
      monthGross += price;
      if (r() < 0.04) {
        push(day, "Refund", `Refund to buyer for Order #${id}`, "", usd(-total), "--", usd(-total));
        if (tax) push(day, "Tax", "Refund to buyer for sales tax", `Order #${id}`, "--", usd(tax), usd(tax));
        balance -= price;
      }
    }
    const adv = -between(400, 1900);
    push(last, "Marketing", "Etsy Ads", `Bill for click-throughs to your shop in ${FULL[m - 1]}`, "--", usd(adv), usd(adv));
    balance += adv;
    push(last, "Deposit", `$${toDecimal(balance)} sent to your bank account`, "", "--", "--", "--");
    etsyMonthly.push(monthGross);
    truth.etsy.gross += monthGross;
    truth.etsy.net += balance;
    truth.etsy.payouts += balance;
    if (m !== options.dropEtsyMonth)
      files.push({ name: `etsy_statement_${year}_${m}.csv`, text: "\ufeff" + ['Date,Type,Title,Info,Currency,Amount,"Fees & Taxes",Net,"Tax Details",Status,"Availability Date"', ...rows.reverse()].join("\n") });
  }

  /* Mercari: yearly sales report. Its 1099-K counts tax and shipping the seller never received. */
  const MH = ["Item Id", "Sold Date", "Canceled Date", "Completed Date", "Item Title", "Order Status", "Shipped to State", "Shipped from State", "Item Price", "Buyer Shipping Fee", "Seller Shipping Fee", "Mercari Selling Fee", "Payment Processing Fee Charged To Seller", "Shipping Adjustment Fee", "Penalty Fee", "Net Seller Proceeds", "Sales Tax Charged to Buyer", "Merchant Fees Charged to Buyer"];
  const merc: string[] = [];
  const us = (m: number, day: number) => `${String(m).padStart(2, "0")}/${String(day).padStart(2, "0")}/${year}`;
  for (let m = 1; m <= 12; m++)
    for (let i = 0, n = between(6, 11); i < n; i++) {
      const day = 1 + Math.floor((i * 24) / n);
      const price = between(12, 95) * 100;
      const free = r() < 0.35;
      const buyerShip = free ? 0 : between(550, 1050);
      const sellerShip = free ? between(550, 1050) : 0;
      const tax = Math.round((price + buyerShip) * 0.07);
      const fee = Math.round((price + buyerShip) * 0.1);
      const net = price - sellerShip - fee;
      const cancelled = r() < 0.05;
      const id = `m${70000000000 + ++serial}`;
      const cells = [id, us(m, day), cancelled ? us(m, day + 1) : "", cancelled ? "" : us(m, day + 3), choose(SECOND), cancelled ? "Cancelled" : "Completed", "TX", "OH", ...[price, buyerShip, sellerShip, fee, 0, 0, 0, cancelled ? 0 : net, tax, 0].map((v) => `$${toDecimal(v)}`)];
      merc.push(cells.map(csvCell).join(","));
      if (!cancelled) {
        truth.mercari.gross += price + buyerShip + tax;
        truth.mercari.net += net;
      }
    }
  merc.push(["Totals:", ...Array(17).fill("")].join(","), `Report generated on ${us(12, 31)}`);
  files.push({ name: `Mercari-Sales-Report-${year}.csv`, text: [MH.join(","), ...merc].join("\n") });

  return { files, forms: { ebay: truth.ebay.gross, etsy: truth.etsy.gross, mercari: truth.mercari.gross }, etsyMonthly, ebayBack, truth };
}
