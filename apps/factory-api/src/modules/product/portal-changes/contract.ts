import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { PORTAL_ASK_HELD, PORTAL_ASK_MAX, PORTAL_ASK_STATES } from '@nexus/factory-domain/product/changes/portal-asks'

/**
 * owr-s4-34 (full list row 12; the Owner's 3A; prototype prod.js:133-138 `prodChanges`, door portal) — the customer's own change asks of a
 * product in its portal catalogue. The shape is FIXED (the web's portal/customer/catalogue/product/api.ts codes against it). Only the words,
 * when and the state: never a number, a person, a decision note, a change order, another party's or an office ask.
 */
export const portalChangeAsksView = output({
  /** This party's asks made from the product page, newest first (at most 50). */
  asks: z.array(
    output({
      id: id(),
      /** The words the customer typed (1 to 200). */
      words: z.string(),
      state: z.enum(PORTAL_ASK_STATES),
      at: instant(),
    }),
  ),
  /** Whether this person may ask now; `held`: why not (NOT_OWN: not the customer's own design — the Owner's 3A). */
  may: output({ ask: z.boolean(), held: z.enum(PORTAL_ASK_HELD).nullable() }),
})
export type PortalChangeAsksView = z.infer<typeof portalChangeAsksView>

export const askChangeBody = input({ words: z.string().trim().min(1).max(PORTAL_ASK_MAX) })
export type AskChangeBody = z.output<typeof askChangeBody>

export const portalChangeAsksContract = defineContract({
  params: input({ styleId: z.string().min(1).max(64) }),
  response: { 200: portalChangeAsksView },
})

export const askChangeContract = defineContract({
  params: input({ styleId: z.string().min(1).max(64) }),
  body: askChangeBody,
  response: { 201: portalChangeAsksView },
})
