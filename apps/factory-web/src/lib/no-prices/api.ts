import { z } from 'zod'
import type { ApiClient } from '../api/client'

const answer = z.object({ people: z.array(z.object({ contactId: z.string(), name: z.string(), email: z.string() })), mayChange: z.boolean() })
export type NoPricesAnswer = z.infer<typeof answer>

/** GET /parties/:partyId/contacts/no-prices: for who writes mails to this customer from this company (anybody else: not found). */
export const readNoPrices = (api: ApiClient, partyId: string, companyId: string, signal?: AbortSignal): Promise<NoPricesAnswer> =>
  api.get(`/parties/${encodeURIComponent(partyId)}/contacts/no-prices?companyId=${encodeURIComponent(companyId)}`, { schema: answer, ...(signal ? { signal } : {}) })
