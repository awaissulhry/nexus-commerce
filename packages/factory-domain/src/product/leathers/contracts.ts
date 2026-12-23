import { z } from 'zod'
import { businessDate, id, input, instant, output } from '../../core/contracts'
import { money } from '../../money/marked'
import { REVISION_STATUSES } from '../styles/revisions'
import { LEATHER_COST_FROM, LEATHERS_MAX } from './rules'

/**
 * owr-s4-5a (S4 step 1 = C9; brief owr-s4-server-B.md § 6 "Shape"): what apps/factory-api's modules/product/leathers and
 * modules/costing/leather-costs accept and answer, and what web B's Materials tab (Main material chips) and Cost tab ("in
 * <leather>") read.
 *
 *   GET /product/styles/:styleId/leathers          product.styles.view (record)   leathersView
 *   PUT /product/styles/:styleId/leathers          the draft rule (may-edit)      leathersBody → leathersView; refusals 409 with
 *                                                                                 the issue path `refusal/<CODE>` (rules.ts)
 *   GET /costing/styles/:styleId/leather-costs     costing.view + the cost grain  leatherCostsView (costs money.cost)
 *
 * The leathers read carries names only, never a cost (the designer and the portal-facing screens read it); the costs read is
 * office only and its figures are marked money.cost.
 */

const words = () => output({ it: z.string(), en: z.string() })
const names = () => z.record(z.string(), z.string()).nullable()

export const leathersParams = input({ styleId: id() })

/** The product's leathers, all at once (ONE command): the style's version and the materials, the main line's among them. */
export const leathersBody = input({
  /** The style's version as read (the read's `version`). */
  version: z.number().int().min(1),
  /** The leathers, each a material of kind LEATHER; twice is refused in words (409 TWICE), not here. */
  itemIds: z.array(id()).min(1).max(LEATHERS_MAX),
})
export type LeathersBody = z.output<typeof leathersBody>

/** One leather the customer can pick (a value of the product's leather group). */
export const leatherRow = output({
  valueId: id(),
  /** The material it stands for; null: a value of a library group that names no material. */
  itemId: id().nullable(),
  /** The material's code (else the value's). */
  code: z.string(),
  name: z.string(),
  nameI18n: names(),
  /** The main line's leather: the cost sheet's own, the reference (0 %), the default on an order line. */
  main: z.boolean(),
})
export type LeatherRow = z.infer<typeof leatherRow>

/** A leather the product may be made in (the chips): an ACTIVE, not blocked material of kind LEATHER of its company or every company. */
export const leatherChoice = output({ itemId: id(), code: z.string(), name: z.string(), nameI18n: names() })

export const leathersView = output({
  styleId: id(),
  /** The style's version: the PUT sends it back (a change bumps it). */
  version: z.number().int(),
  /** The leather group; null: none yet (the first PUT makes it). */
  groupId: id().nullable(),
  groupCode: z.string().nullable(),
  /** The product's own group (LEATHER-<code>); false: a library group other products offer too (read here, changed in the library). */
  own: z.boolean(),
  /** The material of the newest revision's main line; null: no main line yet. */
  mainItemId: id().nullable(),
  /** The main leather first, then the group's order. Empty while the product offers no leather group. */
  leathers: z.array(leatherRow),
  /**
   * owr-s4-15b (look round 3 SP-7 / W80 / C4): the newest revision's main material by name — the domain's ONE rule (product/sheet/paper
   * mainMaterialNamesOf: the leathers, else the main line's material, else the leather lines), the one the release gate's leather check,
   * the sheet's PDF and the Tech pack read. Names only (Sam reads it too: never a cost, never a code). Empty: none chosen.
   */
  mainMaterial: z.array(z.string()),
  /** The leathers a customer can pick though the newest version's list of materials does not follow the pick, and the leathers that are cut then (rules.ts cutInstead). */
  notInList: z.array(output({ valueId: id(), name: z.string(), nameI18n: names(), cut: z.array(z.string()) })).default([]),
  choices: z.array(leatherChoice),
  mayChange: z.boolean(),
  /** Why not, in words; null when the person may change them. */
  held: words().nullable(),
})
export type LeathersView = z.infer<typeof leathersView>

// ---- GET /costing/styles/:styleId/leather-costs ---------------------------------------------------------------------------

export const leatherCostsQuery = input({
  revisionId: id(),
  /** A product of every company is costed for this company (else the company the page works in). */
  companyId: id().optional(),
})
export type LeatherCostsQuery = z.output<typeof leatherCostsQuery>

export const leatherCostRow = output({
  valueId: id(),
  itemId: id().nullable(),
  name: z.string(),
  main: z.boolean(),
  /** One piece now in this leather, in the base size (the main leather: the cost sheet's own); null while a part is not known. */
  costNow: money.cost(z.string().nullable()),
  /** The standard the orders count with in this leather; null: none kept yet. */
  standard: money.cost(z.string().nullable()),
  from: z.enum(LEATHER_COST_FROM).nullable(),
  /** Worked out on read (the kept total + this leather's own cost today), not kept itself. */
  workedOut: z.boolean(),
  /** What is not known, in words. */
  missing: z.array(z.string()),
})

export const leatherCostsView = output({
  styleId: id(),
  revision: output({ id: id(), revision: z.number().int(), status: z.enum(REVISION_STATUSES) }),
  companyId: id(),
  currency: z.string(),
  baseSize: z.string().nullable(),
  on: businessDate(),
  /** The kept standard (the main leather's): its number and day; null: none kept. */
  kept: output({ version: z.number().int(), keptAt: instant() }).nullable(),
  leathers: z.array(leatherCostRow),
  words: words(),
})
export type LeatherCostsView = z.infer<typeof leatherCostsView>
