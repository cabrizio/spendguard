// Goal vault progress (003 data-model "Vault progress"). Exact integer cents
// as bigint, decimal strings on the wire, household-local ISO dates.

export type VaultProgress = {
  percent: number;
  stillToSaveCents: string;
  suggestedMonthlyCents: string | null;
  reached: boolean;
  targetPassed: boolean;
};

const monthIndex = (date: string) =>
  Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

export function vaultProgress(
  holdingCents: string,
  targetCents: string,
  targetOn: string | null,
  today: string,
): VaultProgress {
  const holding = BigInt(holdingCents);
  const target = BigInt(targetCents);
  if (target <= 0n) throw new RangeError("Target must be positive");
  const positive = holding > 0n ? holding : 0n;
  const still = target > holding ? target - holding : 0n;
  const percent = Number((positive * 100n) / target);
  const targetPassed = targetOn !== null && targetOn < today;

  let suggested: bigint | null = null;
  if (targetOn !== null && !targetPassed) {
    // Calendar months from next month through the target month, inclusive.
    // A target in the current month spreads over that one month.
    const months = BigInt(
      Math.max(1, monthIndex(targetOn) - monthIndex(today)),
    );
    suggested = (still + months - 1n) / months;
  }
  return {
    percent,
    stillToSaveCents: still.toString(),
    suggestedMonthlyCents: suggested === null ? null : suggested.toString(),
    reached: holding >= target,
    targetPassed,
  };
}
