import { z } from 'zod'
import { CONTACT_STEPS, CONTACT_UNTILS } from '@nexus/factory-domain/threads/designer/contact'
import { DESIGNER_PASS_KINDS, DESIGNER_PASS_STATES } from '@nexus/factory-domain/threads/designer/passes'

/** The answers of the designer's wall as the pages read them (apps/factory-api platform/threads/designer/contract.ts; names exact). */

const person = z.object({ id: z.string(), name: z.string() })
const orderType = z.enum(['SalesOrder', 'PortalOrderRequest'])

export const contactSchema = z.object({
  contactId: z.string(),
  user: person,
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  step: z.enum(CONTACT_STEPS),
  record: z.object({ type: orderType, id: z.string(), label: z.string() }).nullable(),
  until: z.enum(CONTACT_UNTILS),
  untilDay: z.string().nullable(),
  since: z.string(),
  by: z.string().nullable(),
})
export type Contact = z.infer<typeof contactSchema>

export const contactsSchema = z.object({
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  /** Every design asked on this order is approved. */
  designApproved: z.boolean().default(false),
  designers: z.array(z.object({ user: person, works: z.boolean().default(false), step: z.enum(CONTACT_STEPS), here: contactSchema.nullable(), all: contactSchema.nullable() })),
  mayChange: z.boolean(),
})
export type ContactsRead = z.infer<typeof contactsSchema>
export type DesignerContact = ContactsRead['designers'][number]

export const openContactsSchema = z.object({ contacts: z.array(contactSchema), capped: z.boolean() })
export const setContactSchema = z.object({ actId: z.string().nullable(), step: z.enum(CONTACT_STEPS), contact: contactSchema.nullable() })
export const stopContactsSchema = z.object({ actId: z.string().nullable(), stopped: z.number() })
export const undoneSchema = z.object({ undone: z.number() })

export const passSchema = z.object({
  id: z.string(),
  version: z.number(),
  kind: z.enum(DESIGNER_PASS_KINDS),
  state: z.enum(DESIGNER_PASS_STATES),
  designer: person,
  words: z.string(),
  attachments: z.array(z.object({ id: z.string(), kind: z.string(), originalName: z.string(), contentType: z.string(), sizeBytes: z.number(), status: z.string() }).passthrough()),
  messageId: z.string().nullable(),
  sentMessageId: z.string().nullable(),
  change: z.object({ requestId: z.string(), status: z.string(), words: z.string().nullable() }).nullable(),
  design: z.object({ fileId: z.string().nullable(), number: z.string().nullable(), language: z.enum(['it', 'en']) }).nullable().default(null),
  approval: z.object({ requestId: z.string(), version: z.number(), status: z.string(), by: z.string().nullable(), at: z.string().nullable(), takeBack: z.boolean() }).nullable().default(null),
  at: z.string(),
  moved: z.object({ at: z.string(), by: z.string().nullable(), words: z.string().nullable(), stopped: z.boolean() }).nullable(),
  may: z.object({ send: z.boolean(), decline: z.boolean(), takeBack: z.boolean(), undo: z.boolean() }),
})
export type Pass = z.infer<typeof passSchema>
const changeSchema = z.object({ requestId: z.string(), words: z.string().nullable(), at: z.string(), designers: z.array(person) })
export type OpenChange = z.infer<typeof changeSchema>
export const passesSchema = z.object({ party: person.nullable(), passes: z.array(passSchema), changes: z.array(changeSchema).default([]) })
export type PassesRead = z.infer<typeof passesSchema>
export const onePassSchema = z.object({ pass: passSchema })
