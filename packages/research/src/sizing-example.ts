/**
 * EDUCATIONAL EXAMPLE. Fixed, round, invented inputs that show how the trade
 * desk sizes a long spot position. It is not a quote, not live data, not a
 * market and not a result. It never feeds a live verdict, a seal, a receipt,
 * a statistic, a leaderboard or any API.
 *
 * It uses positionMath, the same function the live Trade Check uses, so the
 * arithmetic shown is exactly the desk's. It does not use a route quote: the
 * costs below are stated assumptions, labeled as such.
 */
import { positionMath, type PositionMath } from "./trade-check.js";

export const EXAMPLE = {
  kind: "educational_example" as const,
  live: false as const,
  label: "Educational example: fixed inputs, not a quote, not live, not a result",
  /** Invented reference price for an invented token. */
  referencePrice: 100,
  /** Assumed costs, a flat 0.20% each way. Real quotes vary with size and market. */
  entryCostPct: 0.2,
  exitCostPct: 0.2,
  stop: 98,
  targets: [
    { label: "T1", price: 104 },
    { label: "T2", price: 107 },
  ],
  minRR: 1.5,
};

export interface ExampleResult extends PositionMath {
  kind: "educational_example";
  live: false;
  sizeUsd: number;
  budgetUsd: number;
  buyPrice: number;
  quantity: number;
  /** Words for the example's own outcome. Never a live state name. */
  outcome: "example_fits" | "example_over_budget" | "example_low_reward" | "example_over_budget_and_low_reward" | "example_invalid";
}

export function sizingExample(sizeUsd: number, budgetUsd: number): ExampleResult {
  const buyPrice = EXAMPLE.referencePrice * (1 + EXAMPLE.entryCostPct / 100);
  const valid = Number.isFinite(sizeUsd) && sizeUsd > 0 && Number.isFinite(budgetUsd) && budgetUsd > 0;
  const quantity = valid ? sizeUsd / buyPrice : 0;
  const pm = positionMath({
    sizeUsd: valid ? sizeUsd : 0, budgetUsd: valid ? budgetUsd : 0, quantity,
    exitCostFraction: EXAMPLE.exitCostPct / 100, stop: EXAMPLE.stop, targets: EXAMPLE.targets, minRR: EXAMPLE.minRR,
  });
  const outcome: ExampleResult["outcome"] = !valid
    ? "example_invalid"
    : !pm.fitsBudget && !pm.meetsMinRR ? "example_over_budget_and_low_reward"
    : !pm.fitsBudget ? "example_over_budget"
    : !pm.meetsMinRR ? "example_low_reward"
    : "example_fits";
  return { ...pm, kind: "educational_example", live: false, sizeUsd, budgetUsd, buyPrice, quantity, outcome };
}
