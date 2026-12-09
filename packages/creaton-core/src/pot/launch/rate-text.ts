/** How a daily rate a person types is read: a percent a day, as parts per million of the project's money. Pure. */

/** A percent a day typed by a person, as parts per million: "0.10" is 1000. Null when it is not a rate. */
export function parseRate(text: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{0,4}))?$/.exec(text.trim().replace(/%$/, ""));
  if (!m) return null;
  return Number(m[1]) * 10_000 + Number((m[2] ?? "").padEnd(4, "0") || "0");
}
