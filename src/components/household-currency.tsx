"use client";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import {
  currencyLabel,
  formatMoney,
  moneyHint,
  moneyInputValue,
  parseMoneyInput,
  type AmountRules,
  type Currency,
  type MoneyError,
} from "@/lib/money";

// Spec 003: set once per page from the household row the server loaded.
// There is deliberately no default. A missing provider is a bug, and falling
// back to USD would show euro amounts as dollars.
const CurrencyContext = createContext<Currency | null>(null);

export function HouseholdCurrency({
  currency,
  children,
}: {
  currency: Currency;
  children: ReactNode;
}) {
  return <CurrencyContext value={currency}>{children}</CurrencyContext>;
}

export function useMoney() {
  const currency = useContext(CurrencyContext);
  if (!currency)
    throw new Error("useMoney() needs a HouseholdCurrency provider");
  return useMemo(
    () => ({
      currency,
      label: currencyLabel(currency),
      format: (
        cents: string | number | bigint,
        options?: Parameters<typeof formatMoney>[2],
      ) => formatMoney(cents, currency, options),
      parse: (text: string, rules?: AmountRules) =>
        parseMoneyInput(text, currency, rules),
      inputValue: (cents: number | bigint) => moneyInputValue(cents, currency),
      hint: (error: MoneyError, rules?: AmountRules) =>
        moneyHint(error, currency, rules),
    }),
    [currency],
  );
}
