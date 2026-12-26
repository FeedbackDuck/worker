import { z } from "zod";

/** TanStack Router JSON-parses scalar search values, so coerce q back to text. */
export const querySearchSchema = z.object({
  q: z.union([z.string(), z.number(), z.boolean()]).transform(String).optional().catch(undefined),
});
