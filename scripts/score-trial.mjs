import { readFileSync } from "node:fs";

const slots = ["P1", "P2", "P3", "P4", "P5"];
const flags = ["firstTime", "unaided", "purchaseCorrect", "balanceCorrect"];

export function scoreTrial(results) {
  if (
    !results ||
    Object.keys(results).length !== slots.length ||
    !slots.every((slot) => Object.hasOwn(results, slot))
  )
    throw new Error("Use exactly five anonymous slots P1 through P5.");
  let observed = 0,
    passed = 0;
  for (const slot of slots) {
    const row = results[slot];
    if (row === null) continue;
    if (
      !row ||
      Object.keys(row).length !== flags.length + 1 ||
      !flags.every((key) => typeof row[key] === "boolean") ||
      !Number.isFinite(row.seconds) ||
      row.seconds <= 0
    )
      throw new Error(
        `Invalid observation in ${slot}. See the moderator guide.`,
      );
    if (!row.firstTime)
      throw new Error(`${slot} needs a first-time participant.`);
    observed++;
    if (
      row.unaided &&
      row.purchaseCorrect &&
      row.balanceCorrect &&
      row.seconds < 60
    )
      passed++;
  }
  const status = observed < 5 ? "pending" : passed >= 4 ? "passed" : "failed";
  return { status, observed, passed };
}

if (import.meta.main) {
  const file = new URL(
    "../specs/001-family-budget/trial-results.json",
    import.meta.url,
  );
  const { status, observed, passed } = scoreTrial(
    JSON.parse(readFileSync(file, "utf8")),
  );
  console.log(
    `Usability trial ${status}. Observed ${observed}/5. Successful attempts ${passed}.`,
  );
  if (status !== "passed") process.exitCode = 1;
}
