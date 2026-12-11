// creabuzz: money and size formatting for sealed (paid) posts.

const USDC_DECIMALS = 6;

/** "5000000" → "5.00", "1234567" → "1.234567", "0" → "0.00". */
export function formatTokenAmount(
  baseUnits: string,
  decimals = USDC_DECIMALS,
): string {
  if (!/^\d+$/.test(baseUnits)) {
    return baseUnits;
  }
  const padded = baseUnits.padStart(decimals + 1, "0");
  const whole = padded
    .slice(0, padded.length - decimals)
    .replace(/^0+(?=\d)/, "");
  const fraction = padded.slice(padded.length - decimals).replace(/0+$/, "");
  return `${whole}.${fraction.padEnd(2, "0")}`;
}

/** "5" → "5000000", "1.5" → "1500000"; null for anything else. */
export function parseTokenAmount(
  input: string,
  decimals = USDC_DECIMALS,
): string | null {
  const trimmed = input.trim();
  const match = /^(\d+)(?:\.(\d*))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const [, whole, fraction = ""] = match;
  if (fraction.length > decimals) {
    return null;
  }
  const units = `${whole}${fraction.padEnd(decimals, "0")}`.replace(
    /^0+(?=\d)/,
    "",
  );
  return units;
}

/** Human file size: 1536 → "1.5 KB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

/** "Creabuzz, Atlas and Kite" */
export function joinNames(names: string[]): string {
  if (names.length <= 1) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
