import { z } from "zod";
import type { Currency } from "@/lib/money";
import { Constants } from "./database.types";

const currency = z.enum(Constants.public.Enums.household_currency);

// Spec 003: every page that shows or accepts money validates the household
// row's currency. An unknown or missing value makes the page unavailable; it
// never falls back to USD.
export function readCurrency(value: unknown): Currency | null {
  const result = currency.safeParse(value);
  return result.success ? result.data : null;
}
