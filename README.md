# marketplace-sales-csv

Reads the sales files US sellers download from eBay, Etsy, Poshmark, Mercari, Depop, Whatnot, Amazon, TikTok Shop, Shopify and PayPal, and turns each row into the same shape. Amounts are whole cents. No dependencies.

It's the file reader behind [MatchMyK](https://matchmyk.vercel.app), a free tool that shows why a 1099-K doesn't match what reached your bank.

```ts
import { readSalesCsv } from "marketplace-sales-csv";

const file = readSalesCsv("ebay.csv", text);
if ("unknown" in file) console.log(file.hint ?? "Not a layout we know");
else for (const t of file.txns) console.log(t.date, t.kind, t.title, t.net, t.parts);
```

Install from GitHub with `npm install github:gpgprogrammer/marketplace-sales-csv`.

## What you get

Each transaction has a `net`, which is its effect on the marketplace balance, and `parts`, which say where the money went: `item`, `shipping`, `refund`, `commission`, `processing`, `ads`, `label`, `payout` and so on.

**The parts always add up to the net.** If a row's columns don't add up, the gap goes into `unclassified` and the file gets a warning. Nothing is dropped quietly. Skipped rows are counted in `skipped` with a reason.

Money the marketplace collected but never paid you is kept apart, in `memoTax` and `memoShipping`.

## Notes on each file

Things that aren't obvious until your totals are wrong.

### eBay: Transaction report
Seller Hub > Payments > Reports

- About a dozen lines of notes come before the header row.
- Empty cells are `--`.
- **An order with several items is one row with the money and then one row per item.** The first row has the net amount but no item prices or fees. The item rows have prices and fees but no net amount. Skip the rows with a blank net and you lose the fees.
- `eBay collected tax` is for information. It isn't in the net or the gross.
- `Type` can be Order, Refund, Claim, Payment dispute, Shipping label, Other fee, Payout, Charge, Transfer, Hold, Reserve, Purchase, Adjustment and Withheld tax. Purchase is something the seller bought.
- The Orders report looks similar but has no fees or payouts.

### Etsy: monthly statement
Shop Manager > Finances > Monthly statements

- **The Sale row includes the buyer's sales tax.** A separate Tax row, titled "Sales tax paid by buyer", takes it back out. Add up only the Sale rows and you'll be too high.
- A deposit's amount is only in its title: `$412.09 sent to your bank account`. The number columns are `--`.
- The Sale row says "Payment for Order #…". The product name is on the matching "Transaction fee: …" row.
- Match fee names before product names. "Transaction fee: Floral pattern" isn't a Pattern subscription.

### Poshmark: sales report
Seller Hub > Insights > Sales Report

- Notes come before the header row.
- There's no commission column. It's `Order Price`, less `Your Earnings`, `Seller Shipping Discount` and `Upgraded Shipping Label Fee`.

### Mercari: yearly sales report
Seller Dashboard > Sales Report > Yearly Reports

- The last rows are a `Totals` row and a "Report generated" line. Leave them out.
- Cancelled orders are in the file with their full price. Check `Order Status`.
- `Buyer Shipping Fee` and `Sales Tax Charged to Buyer` never reach the seller, but Mercari counts them in its 1099-K.

### Depop: sales download
Selling Hub > Stats > Download sales, three months at a time

- No payout column. Work it out from the price and fees.
- **Nothing says who got the shipping money.** With a Depop label it goes to the carrier. If the seller ships it themselves, it goes to them. Pass `{ depopOwnShipping: true }` for the second kind. On fully refunded orders the amounts give it away, and the reader uses that.

### Whatnot: weekly orders report and Ledger

- The two overlap. The Ledger shows sales after fees only (`netOnly` is set). Use the weekly report for gross sales and fees.
- Times are UTC.
- The weekly report reader follows the published column layout and has been tested on made-up rows only. If your file doesn't add up, please open an issue.

### Amazon: Transaction report
Payments > Reports Repository > Transaction

- Notes come before the header row.
- Tax is added in columns such as `product sales tax` and taken out in `marketplace withheld tax`.
- The settlement flat file is a different report that splits each order over many rows. This doesn't read it.

### TikTok Shop: Orders export
Seller Center > Orders > Manage orders > Export

- A row of column descriptions sits under the header row.
- **Shipping columns repeat on every item of an order.** Count them once.
- Rows with no `Paid Time` were never paid.
- There are no fees or payouts in it. The file gets a `no-fees` warning.

### Shopify: Payments transactions
Finance > Payouts > View transactions > Export

- Only sales paid through Shopify Payments are here.
- Sales tax isn't split out. The file gets a `tax-inside` warning.
- **`adjustment` means several things:** chargeback fees, credits and Capital loan repayments all use it. The amount goes into `unclassified` with a warning, because repaying a loan isn't an expense.

### PayPal: Activity report
Activity > Statements > Custom > Activity report

- **Nothing says which payments were for goods and services.** The reader leaves out payments with no fee, which is how friends-and-family money looks, and says how many there were.
- A refund points to its sale through `Reference Txn ID`.
- Reversals go both ways. "Reversal of ACH withdrawal transaction" is a bank transfer that bounced, not a refund.
- "Tax withholding to IRS" contains the word "hold". It isn't one.

The readers for TikTok Shop, Shopify and PayPal follow published column names and have been tested on made-up rows only. If your file doesn't add up, please open an issue.

## Dates

Dates are kept exactly as printed, because shifting a December 31 sale by a few hours can change its tax year. Shopify is the exception: it reports by UTC date, so its times are converted to UTC.

## Reporting a problem

[Open an issue](https://github.com/gpgprogrammer/marketplace-sales-csv/issues) for this package or for MatchMyK.

**Please don't attach a real sales file.** It has your buyers' names and addresses in it. Copy the header row and one or two rows with the details changed.

## Not included

US dollar files only. This isn't tax advice, and it isn't connected to any of the marketplaces.

MIT license.
