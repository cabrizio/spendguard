import { readFileSync } from "node:fs";

// SC-004 for feature 002. Five first-time participants. At least four must,
// unaided and within three minutes, save the expected salary and explain
// today's cash, budget remaining and next month's projected closing cash.
const slots = ["P1", "P2", "P3", "P4", "P5"];
const flags = [
  "firstTime",
  "unaided",
  "salaryCorrect",
  "cashExplained",
  "budgetExplained",
  "closingExplained",
];
export const limitSeconds = 180;

export function scoreCashTrial(results) {
  if (
    !results ||
    typeof results !== "object" ||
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
      typeof row !== "object" ||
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
    if (flags.every((key) => row[key]) && row.seconds <= limitSeconds) passed++;
  }
  const status = observed < 5 ? "pending" : passed >= 4 ? "passed" : "failed";
  return { status, observed, passed };
}

if (import.meta.main) {
  const file = new URL(
    "../specs/002-household-cash-flow/trial-results.json",
    import.meta.url,
  );
  const { status, observed, passed } = scoreCashTrial(
    JSON.parse(readFileSync(file, "utf8")),
  );
  console.log(
    `Cash flow trial ${status}. Observed ${observed}/5. Successful attempts ${passed}.`,
  );
  if (status !== "passed") process.exitCode = 1;
}
