import { z } from 'zod'
import { id, input, instant, output, overrideField } from '../../core/contracts'
import { routeStepsInput, routeStepView } from './contracts'
import { LINE_ROUTE_SOURCES } from './route-of-line'

/**
 * The route of each order line (owb-pd2 2.4; design § 5v, § 5z "Route of each line"; S4 settles 2, 3, 5): what
 * GET /sales/orders/:orderId/line-routes answers and what the line's two writes accept. The words of `source` are routeOfLine()'s
 * (REVISION "From the product" · MODEL "Model" · CUSTOMER "For this customer" · EXCEPTION "Only this order"; S3 adds STRUCTURE and
 * RULE). Office only, never a price; the customer never reads a route.
 */

export const LINE_EXCEPTION_REASON_MAX = 500

export const lineRouteView = output({
  lineId: id(),
  seq: z.number().int(),
  product: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
  source: z.enum(LINE_ROUTE_SOURCES),
  /** The model or customer route's name; null: the product's route or the line's own. */
  routeName: z.string().nullable(),
  steps: z.array(routeStepView),
  /** The model routes sales may pick on this line (its revision's MODEL routes for any customer or for the order's). */
  choices: z.array(output({ routeId: id(), name: z.string() })),
  pickedRouteId: id().nullable(),
  exception: output({ reason: z.string(), by: z.string().nullable(), at: instant() }).nullable(),
  /** The line route row's version (sent back by a write); null: the line has none yet. */
  version: z.number().int().nullable(),
  /**
   * owb-pd-lm11s (prototype "Route of each line"): the line's product main picture — its small preview (~320 px, the stripped copy),
   * presigned for 60 seconds — for a reader holding files.read over the file's company; null: no main picture, no right, or no
   * preview yet (the placeholder). Never the original.
   */
  picture: output({ fileId: id(), url: z.string() }).nullable(),
  /** owb-pd-lm11s: the floor changed the route of a basket of this line (a BasketRouteEdit): "Changed on the floor". */
  floorChanged: z.boolean(),
  /**
   * owr-s5-f2 (FLOOR finish audit row 6; P fsteps.js:196-197 floorStepsNote): what the floor changed — each changed basket's name and its
   * route now (department short names), the newest change's reason, and who: a team leader's name only where the site's PERFORMANCE
   * gate is open (else `byHidden`). Null: nothing changed on the floor.
   */
  floorChange: output({
    baskets: z.array(output({ name: z.string(), steps: z.array(z.string()) })),
    why: z.enum(['NOT_NEEDED', 'REDO', 'CUSTOMER', 'OTHER']),
    by: z.string().nullable(),
    byHidden: z.boolean(),
  }).nullable(),
})
export type LineRouteView = z.infer<typeof lineRouteView>

export const lineRoutesView = output({
  /** The basket cards are printed (an OrderPrint FIRST): every route of the order is fixed. */
  frozen: z.boolean(),
  /**
   * What the reader may do now: pick a model (orders.manage), make an exception (product.routing.manage). Once frozen only with
   * owr-s4-ec (BLOCKS E23) `anyway`: frozen, and the reader prints and starts the work (production.print.start): the pick and the
   * exception they hold change with a reason (ROUTE_AFTER_PRINT), then the changed papers are printed again ("Print again").
   */
  may: output({ pick: z.boolean(), exception: z.boolean(), anyway: z.boolean() }),
  lines: z.array(lineRouteView),
})
export type LineRoutesView = z.infer<typeof lineRoutesView>

const rowVersion = () => z.number().int().min(1)

/** Sales picks a model route; null: back to the normal route. `version`: the line route row's, when it has one. */
export const pickLineRouteBody = input({ version: rowVersion().optional(), routeId: id().nullable(), override: overrideField().optional() })
export type PickLineRouteBody = z.output<typeof pickLineRouteBody>

/** The production manager's route for this one line, with why. */
/** At most 50 steps (the wave's guard on SalesOrderLineRoute.exceptionSteps). */
export const LINE_EXCEPTION_STEPS_MAX = 50
export const lineRouteExceptionBody = input({ version: rowVersion().optional(), steps: routeStepsInput().max(LINE_EXCEPTION_STEPS_MAX), reason: z.string().trim().min(1).max(LINE_EXCEPTION_REASON_MAX), override: overrideField().optional() })
export type LineRouteExceptionBody = z.output<typeof lineRouteExceptionBody>

/** owr-s4-ec (BLOCKS E23): `overrideReason` — "Back to the normal route" after the print, with a reason (ROUTE_AFTER_PRINT). */
export const dropLineRouteExceptionQuery = input({ version: z.coerce.number().int().min(1).optional(), overrideReason: z.string().trim().min(3).max(500).optional() })

/** owr-s4-ec (BLOCKS E23): the check a route change after the print passes with a reason (production.print.start; then "Print again"). */
export const ROUTE_AFTER_PRINT = 'ROUTE_AFTER_PRINT'
export const ROUTE_AFTER_PRINT_WORDS = {
  en: 'The basket cards are printed: the route is fixed. Changed anyway, print the changed papers again (Print again).',
  it: 'I cartellini dei cesti sono stampati: il percorso è fissato. Se lo cambi comunque, stampa di nuovo i fogli cambiati (Stampa di nuovo).',
}

/**
 * The refusals of a line's route (code at `refusal/<code>`; the API sends the English words; owr-s4-ec E23: after an OrderPrint FIRST
 * the change is `override/ROUTE_AFTER_PRINT`, passed with a reason — no longer a FROZEN refusal) · ONLY_PRODUCTION_MANAGER 403 (an exception is
 * product.routing.manage's: sales picks a model, nothing more, S4 settle 5) · NOT_A_MODEL 400 (sales picks a MODEL route of the
 * line's product revision, for any customer or for the order's).
 */
export const LINE_ROUTE_REFUSALS = Object.freeze({
  ONLY_PRODUCTION_MANAGER: { en: 'Only the production manager changes the route of one line.', it: 'Solo il responsabile di produzione cambia il percorso di una riga.' },
  NOT_A_MODEL: { en: 'This is not a model route of this product for this customer.', it: 'Questo non è un percorso modello di questo prodotto per questo cliente.' },
})
export type LineRouteRefusal = keyof typeof LINE_ROUTE_REFUSALS
