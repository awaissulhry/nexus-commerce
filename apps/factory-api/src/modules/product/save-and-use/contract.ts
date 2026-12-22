import { z } from 'zod'
import { defineContract, id, input, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { addLineBody, updateLineBody } from '@nexus/factory-domain/product/bom/contracts'
import { MAX_BOM_LINES } from '@nexus/factory-domain/product/bom/rules'
import { MAX_ROUTING_STEPS } from '@nexus/factory-domain/product/routing/rules'
import { TITLE_MAX } from '@nexus/factory-domain/tasks/rules'

/** "Save and use it" (./save.ts), "Go back to this one" (./again.ts) and who gets a change (./who.ts). No price and no cost anywhere. */

const note = z.string().trim().min(1).max(500)
const rows = <Row extends z.ZodType>(row: Row) => z.array(row).max(MAX_BOM_LINES)

export const saveBody = input({
  /** The version on the person's screen, and its count of changes: the one in use, or a started one. */
  revisionId: id(),
  version: z.number().int().min(1),
  /** The whole route, in order: a step that stays by its id, a new one by its department; left out: the route stays. */
  route: z.array(input({ stepId: id().optional(), departmentId: id() })).max(MAX_ROUTING_STEPS).optional(),
  /** The materials that change, come in and go out; left out: they stay. */
  materials: input({
    change: rows(updateLineBody.omit({ version: true }).extend({ lineId: id() })).optional(),
    add: rows(addLineBody.omit({ version: true })).optional(),
    remove: rows(id()).optional(),
  }).optional(),
  /** false: keep it as a started version, somebody else puts it into use. */
  use: z.boolean().default(true),
  /** With `use: false`: the title of a card for who may put it into use, in the asker's own language. */
  ask: z.string().trim().min(1).max(TITLE_MAX).optional(),
  note: note.optional(),
  override: overrideField().optional(),
})
export type SaveBody = z.output<typeof saveBody>

const version = output({ id: id(), revision: z.number().int(), version: z.number().int() })

const saved = output({
  version,
  /** It is the one in use now. */
  used: z.boolean(),
  /** A new version was made for it (else a started one was filled). */
  made: z.boolean(),
  /** The version that was in use until now: Undo uses it again. null: there was none. */
  was: output({ id: id(), revision: z.number().int() }).nullable(),
  /** Orders that were not printed yet and make the new version now. */
  ordersMoved: z.number().int(),
  /** Who got the card; null: nobody by name, or none was asked. */
  asked: z.string().nullable(),
  askFailed: z.boolean(),
})
export type SavedView = z.infer<typeof saved>

const style = input({ styleId: id() })

export const saveContract = defineContract({ params: style, body: saveBody, response: { 200: saved } })

export const againBody = input({ note: note.optional(), override: overrideField().optional() })
export type AgainBody = z.output<typeof againBody>
export const againContract = defineContract({ params: input({ styleId: id(), revisionId: id() }), body: againBody, response: { 200: saved } })

const orders = output({ count: z.number().int(), first: z.array(output({ id: id(), number: z.string() })) })
export const whoContract = defineContract({
  params: style,
  response: {
    200: output({
      /** Orders with pieces of it in work: they keep the version they were printed with. */
      inWork: orders,
      /** Orders with pieces of it still to print: they take the version in use. */
      next: orders,
      may: output({
        /** The person may put a version into use. */
        use: z.boolean(),
        /** May change its materials, and its route. */
        materials: z.boolean(),
        route: z.boolean(),
      }),
    }),
  },
})
export type WhoView = z.infer<(typeof whoContract)['response'][200]>
