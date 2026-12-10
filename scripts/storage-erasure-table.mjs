// Prints the tables in docs/next-version/STORAGE-ERASURE.md from the durability model, so they can be made again.
//
// Run from the repository root:
//   node --experimental-strip-types --no-warnings scripts/storage-erasure-table.mjs
//
// Nothing here is measured: every number is the model's (see the header of
// packages/creaton-core/src/storage/erasure/durability.ts for its assumptions, the main one being that operators
// fail independently of each other).

import {
  cheapestGroup,
  copiesLoss,
  costMultiple,
  groupLoss,
  sharedHitLoss,
} from "../packages/creaton-core/src/storage/erasure/durability.ts";

const REPAIR_DAYS = 7;
const RATES = [0.02, 0.05, 0.1, 0.2];
const DELAYS = [1, 7, 30, 90, Number.POSITIVE_INFINITY];
const GROUPS = [
  [4, 2],
  [10, 5],
  [10, 4],
  [20, 5],
];

/** A loss probability as a short number: 8.8e-9. */
const sci = (x) => (x === 0 ? "0" : x.toExponential(1));
/** The same chance as "one in N" for a plain reading. */
const oneIn = (x) =>
  x === 0 ? "never" : `1 in ${Math.round(1 / x).toLocaleString("en-US")}`;
const times = (x) => `${Number(x.toFixed(2))}x`;

function row(cells) {
  return `| ${cells.join(" | ")} |`;
}

function table(title, head, rows) {
  console.log(`\n${title}\n`);
  console.log(row(head));
  console.log(row(head.map(() => "---")));
  for (const r of rows) console.log(row(r));
}

// Table 1: the chance of losing a file in a year, repair in 7 days, by how the file is kept.
{
  const head = [
    "Yearly loss rate of one operator",
    "2 copies (2x)",
    "3 copies (3x)",
  ];
  for (const [k, m] of GROUPS)
    head.push(`${k}+${m} pieces (${times(costMultiple(k, m))})`);
  const rows = RATES.map((p) => {
    const model = { lossRate: p, repairDays: REPAIR_DAYS };
    const cells = [
      `${Math.round(p * 100)}%`,
      sci(copiesLoss(2, model)),
      sci(copiesLoss(3, model)),
    ];
    for (const [k, m] of GROUPS) cells.push(sci(groupLoss(k, m, model)));
    return cells;
  });
  table(
    `Chance of losing the file within a year (repair after ${REPAIR_DAYS} days on average):`,
    head,
    rows,
  );
}

// Table 2: the cheapest group that is at least as safe as 3 copies.
{
  const rows = RATES.map((p) => {
    const model = { lossRate: p, repairDays: REPAIR_DAYS };
    const target = copiesLoss(3, model);
    const choice = cheapestGroup({ ...model, target });
    return [
      `${Math.round(p * 100)}%`,
      sci(target),
      choice === null ? "none" : `${choice.k}+${choice.m}`,
      choice === null ? "-" : times(choice.cost),
      choice === null ? "-" : sci(choice.loss),
    ];
  });
  table(
    "Cheapest group (at most 32 pieces) at least as safe as 3 copies, repair after 7 days:",
    [
      "Yearly loss rate",
      "3 copies lose",
      "Cheapest group",
      "Cost",
      "That group loses",
    ],
    rows,
  );
}

// Table 3: how much a slow repair costs, at a 10% yearly loss rate.
{
  const model = (days) => ({ lossRate: 0.1, repairDays: days });
  const head = ["Repair after", "3 copies (3x)"];
  for (const [k, m] of GROUPS)
    head.push(`${k}+${m} pieces (${times(costMultiple(k, m))})`);
  const rows = DELAYS.map((days) => {
    const cells = [
      Number.isFinite(days) ? `${days} day${days === 1 ? "" : "s"}` : "never",
      sci(copiesLoss(3, model(days))),
    ];
    for (const [k, m] of GROUPS) cells.push(sci(groupLoss(k, m, model(days))));
    return cells;
  });
  table(
    "Chance of losing the file within a year at a 10% yearly loss rate, by repair speed:",
    head,
    rows,
  );
}

// Table 4: a group repaired slowly against 3 copies repaired quickly, at a 10% yearly loss rate (erasure repair reads k
// pieces, so it may well be slower; this is what that costs).
{
  const copies = copiesLoss(3, { lossRate: 0.1, repairDays: REPAIR_DAYS });
  const rows = [7, 30, 60, 90].map((days) => {
    const loss = groupLoss(10, 5, { lossRate: 0.1, repairDays: days });
    return [
      `${days} days`,
      sci(loss),
      loss < copies
        ? `${times(copies / loss)} safer`
        : `${times(loss / copies)} worse`,
    ];
  });
  table(
    `10+5 pieces repaired after N days against 3 copies repaired after ${REPAIR_DAYS} days (${sci(copies)}), 10% yearly loss rate:`,
    ["10+5 repaired after", "10+5 loses", "Against 3 copies"],
    rows,
  );
}

// Table 5: one shared event (an outage, a bad release, many operators leaving at once) that takes each part with
// chance f, no time to repair.
{
  const SHAPES = [
    ["3 copies", 1, 2],
    ["10+5", 10, 5],
    ["28+4", 28, 4],
  ];
  const rows = [0.2, 0.3, 0.5].map((f) => [
    `${Math.round(f * 100)}%`,
    ...SHAPES.map(
      ([, k, m]) => `${(100 * sharedHitLoss(k, m, f)).toFixed(1)}%`,
    ),
  ]);
  table(
    "Chance of losing the file when one shared event takes each part with chance f:",
    ["f", ...SHAPES.map(([name]) => name)],
    rows,
  );
}

// A plain reading of one line.
{
  const model = { lossRate: 0.1, repairDays: REPAIR_DAYS };
  console.log(
    `\nAt a 10% loss rate and 7 days: 3 copies lose a file ${oneIn(copiesLoss(3, model))} a year; ` +
      `10+5 pieces ${oneIn(groupLoss(10, 5, model))}.`,
  );
}
