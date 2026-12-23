import { z } from 'zod'
import { defineContract, id, input, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { addLineBody, updateLineBody } from '@nexus/factory-domain/product/bom/contracts'
import { MAX_BOM_LINES } from '@nexus/factory-domain/product/bom/rules'
import { routeStepInput } from '@nexus/factory-domain/product/routing/contracts'
import { MAX_ROUTING_STEPS } from '@nexus/factory-domain/product/routing/rules'
import { OPEN_CODES } from '@nexus/factory-domain/product/new-product/open'
import { STAY_WHYS } from '@nexus/factory-domain/product/save-and-use/rules'
import { TITLE_MAX } from '@nexus/factory-domain/tasks/rules'

/** "Save and use it" (./save.ts), "Go back to this one" (./again.ts) and who gets a change (./who.ts). No price and no cost anywhere. */

const note = z.string().trim().min(1).max(500)
const rows = <Row extends z.ZodType>(row: Row) => z.array(row).max(MAX_BOM_LINES)
const ORDERS_MAX = 500
/** The title of the card for who checks the certificate, in the asker's own language; left out: in English. */
const checkAsk = z.string().trim().min(1).max(TITLE_MAX).optional()

export const saveBody = input({
  /** The version on the person's screen, and its count of changes: the one in use, or a started one. */
  revisionId: id(),
  version: z.number().int().min(1),
  /** The whole route, in order: a step that stays by its id, a new one by its department (with the minutes of the ready route it came from); left out: the route stays. */
  route: z.array(routeStepInput).max(MAX_ROUTING_STEPS).optional(),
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
  /** The person's own ticks on the orders that wait; an order named in neither goes by the rule (./orders.ts). */
  orders: input({ take: z.array(id()).max(ORDERS_MAX).optional(), leave: z.array(id()).max(ORDERS_MAX).optional() }).optional(),
  checkAsk,
  note: note.optional(),
  override: overrideField().optional(),
})
export type SaveBody = z.output<typeof saveBody>

const version = output({ id: id(), revision: z.number().int(), version: z.number().int() })

/** An order that keeps its version, or would: only orders the person may see. */
const stayed = output({
  id: id(),
  number: z.string(),
  /** The version it has. */
  version: z.number().int(),
  /** The version the customer said yes to, when the new one is different for them. */
  yesTo: z.number().int().nullable(),
  why: z.enum(STAY_WHYS),
})
const certificates = z.array(output({ number: z.string() }))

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
  /** Orders that were not printed yet and keep their version, each with why. */
  ordersStayed: z.array(stayed),
  /** The certificates that the change touches: their check is open now, and the label waits for it. */
  certificates,
  /** Who got a card to check them; null: nothing to check. `asked` null: nobody by name. */
  check: output({ asked: z.string().nullable(), failed: z.boolean() }).nullable(),
  /** Who got the card; null: nobody by name, or none was asked. */
  asked: z.string().nullable(),
  askFailed: z.boolean(),
})
export type SavedView = z.infer<typeof saved>

const style = input({ styleId: id() })

export const saveContract = defineContract({ params: style, body: saveBody, response: { 200: saved } })

/** Orders put on a version of the product that is, or was, in use; the same with their old version is its Undo. */
export const takeContract = defineContract({
  params: style,
  body: input({ versionId: id(), orders: z.array(id()).min(1).max(ORDERS_MAX) }),
  response: { 200: output({ /** Each with the version it had. */ moved: z.array(output({ id: id(), number: z.string(), from: id() })), stayed: z.array(stayed) }) },
})

export const againBody = input({ /** The Undo of a save: the version it takes back. Somebody saved after it: refused, in words. */ instead: id().optional(), checkAsk, note: note.optional(), override: overrideField().optional() })
export type AgainBody = z.output<typeof againBody>
export const againContract = defineContract({ params: input({ styleId: id(), revisionId: id() }), body: againBody, response: { 200: saved } })

/** The same body, before the press: nothing is written. */
export const lookContract = defineContract({
  params: style,
  body: saveBody,
  response: {
    200: output({
      /** Every order that waits: `takes` by the rule and the person's ticks; `mayTick`: their tick changes it. */
      orders: z.array(output({ id: id(), number: z.string(), version: z.number().int(), yesTo: z.number().int().nullable(), why: z.enum(STAY_WHYS).nullable(), takes: z.boolean(), mayTick: z.boolean() })),
      certificates,
      /** What stays empty when it goes into use, though nothing stops for it: said before the press, so the tick is the person's own. */
      empty: z.array(z.enum(OPEN_CODES)),
      /** What the press would stop at: its code, its own words, and the sentence in both languages where it has one. `asks`: a person who may goes on with a reason; else it has to be repaired first. */
      stops: z.array(output({ code: z.string().nullable(), words: z.string(), said: output({ en: z.string(), it: z.string() }).nullable(), asks: z.boolean() })),
      /** Who does the check of a certificate, by name; null: nobody, or nothing to check. */
      checker: z.string().nullable(),
    }),
  },
})
export type LookView = z.infer<(typeof lookContract)['response'][200]>

const orders = output({ count: z.number().int(), first: z.array(output({ id: id(), number: z.string() })) })
export const whoContract = defineContract({
  params: style,
  response: {
    200: output({
      /** Orders with pieces of it in work: they keep the version they were printed with. */
      inWork: orders,
      /** Orders with pieces of it still to print: they take the version in use. */
      next: orders,
      /** Orders with pieces still to print that stand on an older version: which, why they would stay, and whether a person may take them along. */
      older: z.array(output({ id: id(), number: z.string(), version: z.number().int(), yesTo: z.number().int().nullable(), why: z.enum(STAY_WHYS).nullable(), mayTake: z.boolean() })),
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
