// PROVISIONAL
import { z } from "zod";
import { DateOnly, Metrics } from "./common.js";

export const AnalyticsParams = z.object({
  from: DateOnly,
  to: DateOnly,
  // The live API supports the campaign breakdown only; group_by=day is rejected with 422 not_supported_yet.
  group_by: z.enum(["campaign"]).optional().describe("Break the totals down by campaign. A by-day breakdown is not available yet."),
});
export type AnalyticsParams = z.infer<typeof AnalyticsParams>;

export const AnalyticsOverview = z.looseObject({
  from: DateOnly,
  to: DateOnly,
  totals: Metrics,
  breakdown: z.array(z.looseObject({ key: z.string(), label: z.string(), metrics: Metrics })).nullable(),
});
export type AnalyticsOverview = z.infer<typeof AnalyticsOverview>;
