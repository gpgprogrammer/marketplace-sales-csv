/** All money in the engine is integer cents. Floats never touch a total. */
export type Cents = number;

const BLANK = new Set(["", "--", "-", "—", "–", "n/a", "na", "null", '="-"']);

export function isBlankMoney(raw: string | undefined): boolean {
  return raw === undefined || BLANK.has(raw.trim().toLowerCase());
}

/** Parses US-style money. Returns null for blanks and for text that is not an amount. */
export function parseCents(raw: string | undefined): Cents | null {
  if (raw === undefined) return null;
  let s = raw.trim().replace(/[\u2212\u2012\u2013\u2014]/g, "-").replace(/\u00a0/g, " ");
  if (BLANK.has(s.toLowerCase())) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.includes("-")) {
    negative = true;
    s = s.replace(/-/g, "");
  }
  s = s.replace(/^\+/, "").replace(/USD|US(?=\s*\$)/gi, "").replace(/[$\s]/g, "");
  if (!/^\d{1,3}(,\d{3})*(\.\d+)?$|^\d*(\.\d+)?$/.test(s) || !/\d/.test(s)) return null;
  s = s.replace(/,/g, "");
  const [whole, frac = ""] = s.split(".");
  const digits = (frac + "000").slice(0, 3);
  let cents = Number(whole || "0") * 100 + Number(digits.slice(0, 2));
  if (Number(digits[2]) >= 5) cents += 1;
  if (!Number.isSafeInteger(cents)) return null;
  return negative && cents !== 0 ? -cents : cents;
}

export const cents = (raw: string | undefined): Cents => parseCents(raw) ?? 0;

export function formatCents(value: Cents, opts: { sign?: boolean; symbol?: boolean } = {}): string {
  const abs = Math.abs(value);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = `${opts.symbol === false ? "" : "$"}${whole}.${String(abs % 100).padStart(2, "0")}`;
  if (value < 0) return `\u2212${body}`;
  return opts.sign && value > 0 ? `+${body}` : body;
}

export const toDecimal = (value: Cents): string =>
  `${value < 0 ? "-" : ""}${Math.floor(Math.abs(value) / 100)}.${String(Math.abs(value) % 100).padStart(2, "0")}`;

export const sum = (values: Iterable<number>): number => {
  let total = 0;
  for (const v of values) total += v;
  return total;
};
