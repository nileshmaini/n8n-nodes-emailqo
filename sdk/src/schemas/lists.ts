// PROVISIONAL
import { z } from "zod";
import { Id, PageParams, Timestamp, pageOf } from "./common.js";

export const List = z.looseObject({
  id: Id,
  name: z.string(),
  contact_count: z.number().int(),
  is_consented: z
    .boolean()
    .describe("Recipients opted in. Gmail-connected senders can only send to consented lists."),
  created_at: Timestamp,
});
export type List = z.infer<typeof List>;
export const ListPage = pageOf(List);

export const ListListParams = PageParams;
export const CreateListBody = z.object({
  name: z.string().min(1).max(200),
  is_consented: z.boolean().optional(),
});
export type CreateListBody = z.infer<typeof CreateListBody>;
export const UpdateListBody = CreateListBody.partial();

export const VerifyListBody = z.object({
  offset: z.number().int().min(0).optional().describe("Continue from next_offset of the previous call (default 0)"),
});
export type VerifyListBody = z.infer<typeof VerifyListBody>;

const StatusCounts = z.looseObject({
  valid: z.number().int(),
  risky: z.number().int(),
  invalid: z.number().int(),
  unverified: z.number().int(),
  unknown: z.number().int().describe("Couldn't be confirmed either way (catch-all, unknown, unverifiable)"),
});

export const VerifyListResult = z.looseObject({
  list_id: z.string(),
  done: z.boolean().describe("False when time ran out; call again with next_offset"),
  next_offset: z.number().int().nullable(),
  processed: z.number().int(),
  total_contacts: z.number().int(),
  checked_this_call: z.looseObject({ valid: z.number().int(), risky: z.number().int(), invalid: z.number().int(), unknown: z.number().int(), unverifiable: z.number().int() }),
  list_status: StatusCounts.describe("Where the whole list stands now"),
  limit_reached: z.string().optional().describe("Set when the plan's monthly verifications ran out (Starter and trial: 200 a month); the message says when they reset"),
});
export type VerifyListResult = z.infer<typeof VerifyListResult>;
