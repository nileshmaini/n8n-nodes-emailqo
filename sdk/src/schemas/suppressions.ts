// PROVISIONAL. Emails only, as in the app's suppression_list.
import { z } from "zod";
import { Id, PageParams, Timestamp, pageOf } from "./common.js";

export const SuppressionReason = z.enum(["manual", "unsubscribed", "bounced", "csv_upload"]);

export const Suppression = z.looseObject({
  id: Id,
  email: z.string(),
  reason: SuppressionReason,
  created_at: Timestamp,
});
export type Suppression = z.infer<typeof Suppression>;
export const SuppressionPage = pageOf(Suppression);
export const SuppressionListParams = PageParams.extend({ query: z.string().optional() });

export const AddSuppressionsBody = z.object({ emails: z.array(z.email()).min(1).max(1000) });
export const AddSuppressionsResult = z.looseObject({ added: z.number().int(), already_present: z.number().int() });

export const RemoveSuppressionsBody = z.object({ emails: z.array(z.string()).min(1).max(1000) });
export const RemoveSuppressionsResult = z.looseObject({ removed: z.number().int() });

export const CheckSuppressionsBody = z.object({ emails: z.array(z.string()).min(1).max(1000) });
export const CheckSuppressionsResult = z.looseObject({
  results: z.array(z.looseObject({ email: z.string(), suppressed: z.boolean(), reason: SuppressionReason.nullable() })),
});
export type CheckSuppressionsResult = z.infer<typeof CheckSuppressionsResult>;
