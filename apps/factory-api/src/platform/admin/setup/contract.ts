import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { LOCATION_KINDS } from '@nexus/factory-domain/inventory/locations/rules'
import { notMoney } from '@nexus/factory-domain/money/marked'
import { DOCUMENT_KINDS } from '@nexus/factory-domain/numbering/kinds'
import { SAFETY_STATES } from '@nexus/factory-domain/production/calls/usual'
import { READY_DEPARTMENTS } from '@nexus/factory-domain/production/departments/ready'
import { departmentView } from '../../../modules/production/departments/contract'
import { FLOOR_SESSION } from '@nexus/factory-domain/auth/floor/session'
import { startNumbers } from '../../numbering/contract'
import { addressView } from '../org/contract'

/**
 * "Get the factory ready" (Admin › All settings): what "Fill in the usual things" finds missing, by part, and what one press makes.
 * A part is null when it is not the person's to read; `may` says whether they may fill it.
 */

const number = () => z.number().int()

export const numbersPart = output({
  companies: z.array(
    output({
      companyId: id(),
      code: z.string(),
      name: z.string(),
      may: z.boolean(),
      /** How many series one order needs, and those the company has none of; a fiscal one is made only with a start number the person saw. */
      needed: number(),
      missing: z.array(output({ kind: z.enum(DOCUMENT_KINDS), fiscal: z.boolean(), pattern: z.string() })),
    }),
  ),
})

export const sizesPart = output({
  may: z.boolean(),
  /** The size lists in use the person sees. */
  lists: number(),
  /** The usual lists a press makes: only for a factory with no list at all. */
  missing: z.array(output({ code: z.string(), name: z.string() })),
  /** The lists in use that still say the usual body measures for men, and nobody said that they are right: no label prints with them. */
  look: z.array(output({ id: id(), name: z.string() })),
})

export const departmentsPart = output({
  may: z.boolean(),
  departments: z.array(departmentView),
  /** The kinds of the open departments that a plant has no work centre of. */
  missingCentres: z.array(output({ siteId: id(), siteCode: z.string(), kind: z.string(), name: z.string() })),
  /** The stations a plant lacks for them (named as a press makes them): without one a person stands nowhere on the phone. */
  missingStations: z.array(output({ siteId: id(), siteCode: z.string(), kind: z.string(), name: z.string() })),
})

export const basketsPart = output({
  /** The active plants, and whether a print makes the baskets there. */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), on: z.boolean(), may: z.boolean() })),
})

export const placesPart = output({
  /** The active plants, how many places each has, and the usual ones it lacks (named in the company's language, as a press makes them). */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), places: number(), missing: z.array(output({ kind: z.enum(LOCATION_KINDS), name: z.string() })), may: z.boolean() })),
})

export const morningRunPart = output({
  /** The active plants, and when the plan runs there every day (HH:MM in the site's time zone; null: only when somebody runs it). */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), at: z.string().nullable(), may: z.boolean() })),
  /** The time a press sets. */
  usual: z.string(),
})

/** A help call in the words of the factory's own list. */
const namedCall = output({ code: z.string(), labelIt: z.string(), labelEn: z.string() })

export const helpCallsPart = output({
  /**
   * The active sites with a floor: how many help buttons each shows, whether a person who is hurt can call there (READY; OFF: switched off;
   * NONE: never there), and the usual calls it lacks, SAFETY first. One the site or the factory's list switched off is not lacking. A press
   * makes the missing ones, and switches SAFETY on where it is off.
   */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), calls: number(), safety: z.enum(SAFETY_STATES), missing: z.array(namedCall), may: z.boolean() })),
})

export const emergencyPart = output({
  /** The active sites with a floor: the number its phones show when someone is badly hurt, what its country starts with, and whether the office said that it is right. */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), number: z.string(), start: z.string(), confirmed: z.boolean(), may: z.boolean() })),
})

export const addressesPart = output({
  /** The active sites that take deliveries: whether each says where it is; `usual`: the company's own address, for its only place while that has none. */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), written: z.boolean(), usual: addressView.nullable(), may: z.boolean() })),
})

export const shiftEndsPart = output({
  /** The active sites with a floor: when their shifts end (none: an own phone stays signed in for twelve hours), and the usual ends to propose. */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), ends: z.array(z.string()), usual: z.array(z.string()), may: z.boolean() })),
})

export const machinesPart = output({
  may: z.boolean(),
  types: number(),
  /** The types and signs of trouble a press adds: only for a factory with no type at all. */
  missing: number(),
})

export const cartonsPart = output({
  /** The active companies: how many cartons and boxes each has in use, and the usual ones a press makes while it has none. */
  companies: z.array(
    output({
      companyId: id(),
      name: z.string(),
      boxes: number(),
      missing: z.array(output({ name: z.string(), lengthCm: number(), widthCm: number(), heightCm: number(), maxWeightKg: number() })),
      may: z.boolean(),
    }),
  ),
})

export const packagesPart = output({
  /**
   * The active companies, and whether their customers can ask for a package in the portal. Off is a choice, never something missing: a press
   * of its own switches it (PUT /shipping/package-rules), "Fill in" never does.
   */
  companies: z.array(output({ companyId: id(), name: z.string(), on: z.boolean(), may: z.boolean() })),
})

const countedPart = output({
  /** The person may make one. */
  may: z.boolean(),
  count: number(),
})

/**
 * The products (styles) that are not archived. `ready`: the law stops the first print of at least one of them no more (it is said that it does not
 * protect its rider, or a valid certificate covers it); `stopped`: else the newest one, and what its print waits for.
 */
export const productsPart = output({ ...countedPart.shape, ready: z.boolean(), stopped: output({ id: id(), name: z.string(), waits: z.enum(['PROTECTION', 'CERTIFICATE']), /** The person may answer it. */ may: z.boolean() }).nullable() })

/** Was the first basket ever printed; else the order that is nearest to it: a draft, one sent for the office to confirm, one that waits for a yes, or one to print. */
export const firstBasketPart = output({
  printed: z.boolean(),
  /** The reader is alone, and that is switched on, in every active company: nobody else could release the leather or check what is sewn (approvals/alone). */
  alone: z.boolean(),
  /** The person may write orders. */
  may: z.boolean(),
  order: output({ kind: z.enum(['ORDER', 'REQUEST']), id: id(), state: z.enum(['DRAFT', 'SENT', 'WAITS', 'CONFIRMED']) }).nullable(),
})

/** The customers and brands that are not archived: without one nobody can order. */
export const customersPart = countedPart

/** Prices, never an amount: a price list in force with a price in it, or an agreed price; `draft`: one is written but not in force. */
export const pricesPart = output({ may: z.boolean(), ready: z.boolean(), draft: z.boolean(), /** In force, and no customer has it. */ lone: output({ id: id(), name: z.string() }).nullable() })

export const teamsPart = output({
  /** The active plants, how many teams that take orders each has, and how many people are in them now. */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), teams: number(), people: number(), may: z.boolean() })),
})

export const floorNamesPart = output({
  /**
   * The active sites with a floor: may its records start, by the site's own rule alone (NAMES: they name the worker and the legal basis is on
   * record; STATION: they name the station only; NO_BASIS: they name the worker and no basis is on record: the floor waits).
   */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), state: z.enum(['NAMES', 'STATION', 'NO_BASIS']), /** The three answers of the Italian article; else the day the workers got the letter. */ inItaly: z.boolean(), may: z.boolean() })),
})

export const languagesPart = output({
  /** The active sites with a floor: the languages their screens offer, and those an active worker reads that wait (`letter`: the letter to the workers in force has it). */
  sites: z.array(output({ siteId: id(), companyId: id(), name: z.string(), locales: z.array(z.string()), waiting: z.array(output({ locale: z.string(), workers: number(), letter: z.boolean() })), may: z.boolean() })),
})

export const setupView = output({
  numbers: numbersPart.nullable(),
  sizes: sizesPart.nullable(),
  departments: departmentsPart.nullable(),
  baskets: basketsPart.nullable(),
  places: placesPart.nullable(),
  morningRun: morningRunPart.nullable(),
  helpCalls: helpCallsPart.nullable(),
  /** Only read here: "this number is right" is said for one site at a time (PUT /auth/floor/sites/:siteId/emergency), never by "Fill in". */
  emergency: emergencyPart.nullable(),
  addresses: addressesPart.nullable(),
  shiftEnds: shiftEndsPart.nullable(),
  machines: machinesPart.nullable(),
  cartons: cartonsPart.nullable(),
  packages: packagesPart.nullable(),
  products: productsPart.nullable(),
  firstBasket: firstBasketPart.nullable(),
  prices: notMoney(pricesPart.nullable()),
  customers: customersPart.nullable(),
  teams: teamsPart.nullable(),
  floorNames: floorNamesPart.nullable(),
  languages: languagesPart.nullable(),
})
export type SetupView = z.infer<typeof setupView>

export const readSetupContract = defineContract({ response: { 200: setupView } })

export const FILL_PARTS = ['addresses', 'numbers', 'sizes', 'departments', 'baskets', 'places', 'morningRun', 'helpCalls', 'shiftEnds', 'machines', 'cartons'] as const
export type FillPart = (typeof FILL_PARTS)[number]

/** What the person saw in the list and pressed for. What is there already is left as it is; a part outside their rights is left out. */
export const fillBody = input({
  /** The sites that get the address of their company: the only place of it, while it has none. */
  addresses: z.array(id()).max(200).optional(),
  numbers: z.array(input({ companyId: id(), starts: startNumbers().optional() })).max(50).optional(),
  sizes: z.boolean().optional(),
  /** Ready departments, by the list's number. */
  departments: z.array(number().min(1).max(READY_DEPARTMENTS.length)).max(READY_DEPARTMENTS.length).optional(),
  /** Work centres for the kinds of the departments that are there already (a new department brings its own). */
  workCentres: z.boolean().optional(),
  /** Stations for the kinds of the departments that are there already (a new department brings its own). */
  stations: z.boolean().optional(),
  /** The sites where a print makes the baskets from now on. */
  baskets: z.array(id()).max(200).optional(),
  /** The sites that get the usual places they lack. */
  places: z.array(id()).max(200).optional(),
  /** The sites where the plan runs every morning from now on. */
  morningRun: z.array(id()).max(200).optional(),
  /** The sites that get the usual help calls they lack. */
  helpCalls: z.array(id()).max(200).optional(),
  /** The sites that name no shift end yet, and the ends the person saw in the window (`HH:MM`, the site's time). */
  shiftEnds: z.array(input({ siteId: id(), ends: z.array(z.string().max(5)).min(1).max(FLOOR_SESSION.maxShiftEnds) })).max(200).optional(),
  machines: z.boolean().optional(),
  /** The companies that get the usual cartons, while they have no carton or box in use. */
  cartons: z.array(id()).max(50).optional(),
})
export type FillBody = z.output<typeof fillBody>

export const fillResult = output({
  made: output({ addresses: number(), numbers: number(), sizes: number(), departments: number(), workCentres: number(), stations: number(), baskets: number(), places: number(), morningRun: number(), shiftEnds: number(), helpCalls: number(), machines: number(), cartons: number() }),
  /** Each site that got help calls: which, in their order, and whether its SAFETY was switched on again. */
  helpCalls: z.array(output({ siteId: id(), name: z.string(), added: z.array(namedCall), safetyOn: z.boolean() })),
  /** The parts asked for that the person has no right to fill: nothing was done for them. */
  left: z.array(z.enum(FILL_PARTS)),
})
export type FillResult = z.infer<typeof fillResult>

export const fillContract = defineContract({ body: fillBody, response: { 200: fillResult } })
