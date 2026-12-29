import { MATERIAL_APPROVALS } from '../../../product/bom-structure/rules'
import { CHANGE_ORDER_STATUSES, CHANGE_REQUEST_STATUSES, type ChangeOrderStatus, type ChangeRequestStatus } from '../../../product/changes/rules'
import { CHANGE_KINDS } from '../../../product/changes/screens'
import { COLOUR_SYSTEMS } from '../../../product/colours/rules'
import { ITEM_KINDS, MATERIAL_STATUSES } from '../../../product/materials/rules'
import { POM_KINDS, POM_ZONES } from '../../../product/measures/rules'
import { OPTION_GROUP_KINDS } from '../../../product/options/rules'
import { STYLE_FAMILIES } from '../../../product/styles/contracts'
import { PRODUCT_STYLES_VIEW } from '../../../product/styles/permissions'
import { PPE_CATEGORIES, PRODUCT_TYPES } from '../../../product/styles/rules'
import { OPERATION_STATUSES, WORK_CENTRE_KINDS } from '../../../product/routing/operations'
import { PROJECT_LINK_TYPES, PROJECT_STATUSES } from '../../../projects/rules'
import { SAMPLE_DECISIONS, SAMPLE_KINDS, SAMPLE_STAGES } from '../../../sales/samples/rules'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST, type RowValues } from '../spec'

/** N33 — the filter bars of the product pages. */

/** What the Status column of Products says: a draft with nothing before its release is "Ready for release", every other draft "Draft". */
export const STYLE_LIST_STATES = ['DRAFT', 'READY', 'ACTIVE', 'ARCHIVED'] as const
export type StyleListState = (typeof STYLE_LIST_STATES)[number]
/**
 * What the bar asks about its protection: its category, that nobody said it yet (such a product is of no category), or that somebody said "no" and kept
 * no reason though it can protect (product/styles/protection `sureOfNo`): who keeps the declarations looks at it once.
 */
export const PPE_CHOICES = ['NOT_SAID', 'NO_CAN_PROTECT', ...PPE_CATEGORIES] as const

/**
 * Products. `customer`: who it is made for; `family`: our own range, or made for a customer; `type`: the factory's own product type;
 * `season`: the word as the office wrote it; `company`: what a company makes, with the products that every company makes.
 */
export const STYLE_FILTERS = listFilters({
  list: 'products.styles',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'type', kind: 'choice' },
    { key: 'status', kind: 'choice', values: STYLE_LIST_STATES },
    { key: 'ppe', kind: 'choice', values: PPE_CHOICES },
    { key: 'season', kind: 'choice', codes: true },
    { key: 'family', kind: 'choice', values: STYLE_FAMILIES },
    { key: 'sizeScale', kind: 'choice' },
    { key: 'company', kind: 'choice' },
  ],
})

const YES_NO = ['yes', 'no'] as const
/** What a yes/no field asks: true, false, or undefined (not asked, or both). */
export const yesNo = (values: readonly string[] | null | undefined): boolean | undefined => (values?.length === 1 ? values[0] === 'yes' : undefined)

/**
 * Materials & trims. `colour`: the code of one of its colours, which several materials share. `used`: a draft or released BOM of a
 * product the person sees names it. A missing cost is the "Missing cost" view, which needs the cost right: no field says it.
 */
export const MATERIAL_FILTERS = listFilters({
  list: 'products.materials',
  fields: [
    { key: 'kind', kind: 'choice', values: ITEM_KINDS },
    { key: 'supplier', kind: 'choice' },
    { key: 'status', kind: 'choice', values: MATERIAL_STATUSES },
    { key: 'approval', kind: 'choice', values: MATERIAL_APPROVALS },
    { key: 'colour', kind: 'choice', codes: true },
    { key: 'crVi', kind: 'choice', values: YES_NO },
    { key: 'ppePart', kind: 'choice', values: YES_NO },
    { key: 'used', kind: 'choice', values: YES_NO, needs: [PRODUCT_STYLES_VIEW] },
  ],
})

/** Whose round it is, as the list says it: "You" or "A colleague" (no name in this list), or nobody. */
export const ROUND_OWNERS = ['me', 'other', 'none'] as const

/** Samples & prototypes. `internal`: a round for no customer. `due` late: before today and not decided or cancelled, as the Due column says. */
export const SAMPLE_FILTERS = listFilters({
  list: 'products.samples',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'internal', kind: 'choice', values: YES_NO },
    { key: 'kind', kind: 'choice', values: SAMPLE_KINDS },
    { key: 'stage', kind: 'choice', values: SAMPLE_STAGES },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'product', kind: 'choice' },
    { key: 'decision', kind: 'choice', values: SAMPLE_DECISIONS },
    { key: 'owner', kind: 'choice', values: ROUND_OWNERS },
  ],
})

/** A change's state as its Status column says it: one set of words over the three kinds (WAITING: a change order or an SMV change that waits for approval). */
export const CHANGE_STATES = ['OPEN', 'IN_REVIEW', 'ACCEPTED', 'DONE', 'DRAFT', 'WAITING', 'APPROVED', 'RELEASED', 'REJECTED', 'CANCELLED'] as const
export type ChangeState = (typeof CHANGE_STATES)[number]
const among = <Status extends string>(statuses: readonly Status[], states: readonly string[]): Status[] => statuses.filter((status) => states.includes(status === 'SUBMITTED' ? 'WAITING' : status))
export const requestStatusesOf = (states: readonly string[]): ChangeRequestStatus[] => among(CHANGE_REQUEST_STATUSES, states)
export const orderStatusesOf = (states: readonly string[]): ChangeOrderStatus[] => among(CHANGE_ORDER_STATUSES, states)

/**
 * Changes & versions: change requests, change orders and SMV changes as one list, so each of the three reads takes the one term
 * (a read whose kind is not asked answers no row). `customer`: whose product it is, or who asked; an SMV change has no product.
 */
export const CHANGE_FILTERS = listFilters({
  list: 'products.changes',
  fields: [
    { key: 'kind', kind: 'choice', values: CHANGE_KINDS },
    { key: 'status', kind: 'choice', values: CHANGE_STATES },
    { key: 'product', kind: 'choice' },
    { key: 'raised', kind: 'day', words: PAST },
    { key: 'customer', kind: 'choice' },
  ],
})

/** The versions released (the same page's other list, `?f2=`). */
export const RELEASED_FILTERS = listFilters({
  list: 'products.changes.released',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'customer', kind: 'choice' },
    { key: 'released', kind: 'day', words: PAST },
  ],
})

/**
 * Projects. `customer`: the outside company (a customer or a supplier); `internal`: office only, no outside company; `due`: the
 * target date, late when it is before today and the project is not closed; `linked`: the kind of a record it links.
 */
export const PROJECT_FILTERS = listFilters({
  list: 'products.projects',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'internal', kind: 'choice', values: YES_NO },
    { key: 'status', kind: 'choice', values: PROJECT_STATUSES },
    { key: 'lead', kind: 'choice' },
    { key: 'due', kind: 'day', words: ['late', 'today', 'this-week', 'next-week', 'this-month', 'next-30-days'] },
    { key: 'season', kind: 'choice', codes: true },
    { key: 'linked', kind: 'choice', values: PROJECT_LINK_TYPES },
  ],
})

/** Operations. `machine`, `skill`: the words the office wrote on the operation; `used`: a routing the person sees names it; `minutes`: its standard minutes. */
export const OPERATION_FILTERS = listFilters({
  list: 'products.operations',
  fields: [
    { key: 'department', kind: 'choice', values: WORK_CENTRE_KINDS },
    { key: 'machine', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', values: OPERATION_STATUSES },
    { key: 'used', kind: 'choice', values: YES_NO },
    { key: 'skill', kind: 'choice', codes: true },
    { key: 'minutes', kind: 'number' },
  ],
})

/** Which way a proposed SMV goes against the operation's minutes of today. SAME: only how it is built changes (its allowances). */
export const SMV_DIRECTIONS = ['MORE', 'FEWER', 'SAME'] as const

/**
 * SMV changes waiting (the same page, its own view). `askedBy`: who proposed it, as the row names them. `effective`: the day it would
 * apply from; `late`: that day is past and the change still waits (every row of the list does). `change`: the difference in minutes,
 * without its sign; `direction` says which way.
 */
export const SMV_WAITING_FILTERS = listFilters({
  list: 'products.operations.2',
  fields: [
    { key: 'operation', kind: 'choice' },
    { key: 'askedBy', kind: 'choice' },
    { key: 'raised', kind: 'day', words: PAST },
    { key: 'effective', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'direction', kind: 'choice', values: SMV_DIRECTIONS },
    { key: 'change', kind: 'number' },
  ],
})

export interface SmvWaitingFacts {
  readonly operationId: string
  readonly proposedById: string
  /** The business day it was proposed on. */
  readonly raised: string
  readonly effectiveFrom: string
  /** In thousandths of a minute, as both columns keep them: no rounding between them. */
  readonly oldMinutes: number
  readonly newMinutes: number
}
export const SMV_WAITING_VALUES: RowValues<typeof SMV_WAITING_FILTERS, SmvWaitingFacts> = {
  operation: (row) => row.operationId,
  askedBy: (row) => row.proposedById,
  raised: (row) => row.raised,
  effective: (row) => row.effectiveFrom,
  direction: (row) => (row.newMinutes > row.oldMinutes ? 'MORE' : row.newMinutes < row.oldMinutes ? 'FEWER' : 'SAME'),
  change: (row) => Math.abs(row.newMinutes - row.oldMinutes) / 1000,
}

/** Colours & artwork. `family`: the word the office wrote; `photo`: a picture of the colour is there. */
export const COLOUR_FILTERS = listFilters({
  list: 'products.colours',
  fields: [
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
    { key: 'system', kind: 'choice', values: COLOUR_SYSTEMS },
    { key: 'family', kind: 'choice', codes: true },
    { key: 'photo', kind: 'choice', values: YES_NO },
  ],
})

/** The branding sets on the same page. */
export const BRANDING_SET_FILTERS = listFilters({
  list: 'products.colours.2',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
  ],
})

/** Options & rules. `product`: a product that offers the group now; `outside`: an option of the group takes a garment outside its certificate. */
export const OPTION_FILTERS = listFilters({
  list: 'products.options',
  fields: [
    { key: 'kind', kind: 'choice', values: OPTION_GROUP_KINDS },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
    { key: 'product', kind: 'choice' },
    { key: 'outside', kind: 'choice', values: YES_NO },
  ],
})

/** The four views of Sizes & measurements, one bar each. `used`: a product is sized on the scale. */
export const SIZE_SCALE_FILTERS = listFilters({
  list: 'products.sizes',
  fields: [
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
    { key: 'used', kind: 'choice', values: YES_NO },
  ],
})
export const POM_FILTERS = listFilters({
  list: 'products.sizes.2',
  fields: [
    { key: 'kind', kind: 'choice', values: POM_KINDS },
    { key: 'zone', kind: 'choice', values: POM_ZONES },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
  ],
})
export const GRADE_RULE_FILTERS = listFilters({
  list: 'products.sizes.3',
  fields: [
    { key: 'sizeScale', kind: 'choice' },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
  ],
})
export const TEMPLATE_FILTERS = listFilters({
  list: 'products.sizes.4',
  fields: [
    { key: 'type', kind: 'choice', values: PRODUCT_TYPES },
    { key: 'status', kind: 'choice', values: ['ACTIVE', 'ARCHIVED'] },
  ],
})
