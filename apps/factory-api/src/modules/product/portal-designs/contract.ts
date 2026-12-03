import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { NEW_DESIGN_KINDS, NEW_DESIGN_NAME_MAX } from '@nexus/factory-domain/product/portal-designs/rules'

/**
 * owr-s4-f8 (finish audit PORTAL H10; prototype prod.js:153-167 `prodNew`): the customer's "A new design… → Ask the factory" — the name
 * and the kind of the window; the answer names the draft product made (its page opens next). The shape is FIXED (the web's
 * portal/customer/catalogue/api.ts codes against it).
 */
export const newDesignBody = input({ name: z.string().trim().min(1).max(NEW_DESIGN_NAME_MAX), kind: z.enum(NEW_DESIGN_KINDS) })
export type NewDesignBody = z.output<typeof newDesignBody>

export const newDesignView = output({ styleId: id(), code: z.string() })
export type NewDesignView = z.infer<typeof newDesignView>

export const newDesignContract = defineContract({ body: newDesignBody, response: { 201: newDesignView } })
