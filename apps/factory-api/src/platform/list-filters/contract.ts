import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { LIST_KEY, VIEW_LIMITS } from '@nexus/factory-domain/views/state'
import { FILTER_LIMITS } from '@nexus/factory-domain/views/filters/term'

/** N33: the choices of one field of a list's filter bar (./source says where they come from). */
export const filterChoicesContract = defineContract({
  params: input({ list: z.string().regex(LIST_KEY).max(VIEW_LIMITS.listKey), field: z.string().regex(/^[a-z][A-Za-z0-9]{0,39}$/) }),
  querystring: input({
    q: z.string().trim().max(FILTER_LIMITS.search).optional(),
    /** The picked values, comma separated: they are answered too (those the person may see). */
    picked: z
      .string()
      .max(FILTER_LIMITS.term)
      .optional()
      .transform((value) => (value ? [...new Set(value.split(',').filter((entry) => entry !== ''))].slice(0, FILTER_LIMITS.values) : [])),
    /** The list stands on one customer's page: only their rows give choices. */
    party: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  }),
  response: { 200: output({ choices: z.array(output({ value: z.string(), label: z.string(), names: z.record(z.string(), z.string()).optional() })), more: z.boolean() }) },
})
