import { z } from 'zod'
import { id, instant, output } from '../core/contracts'

/**
 * "Take this import back": what an import made and nobody uses goes, what is used stays and is named, and the person reads both BEFORE the press.
 *
 * To go is to be put away (archived), never deleted: its history stays, and "Bring it back" gives the same record again. Its code, its SKUs and
 * its barcodes are free at once (`awayCode`), so that the corrected file comes in like new.
 *
 * Used is whatever points to the record, asked of the database's own keys, so a table that comes later counts too. What a person changed on the
 * record itself (its name, its season) is no use of it: it goes with its changes and comes back with them, and how many were changed is said.
 */

/** Why a product stays, in the order a person looks for it: the first one is said. */
export const STAYS_BECAUSE = ['IN_USE', 'ORDER', 'PRICE', 'WORK', 'PAPER', 'MATERIALS', 'PICTURE', 'NOTE', 'ADDED', 'OTHER'] as const
export type StaysBecause = (typeof STAYS_BECAUSE)[number]

/** Why a list of sizes that an import made stays: products that stay have it, or somebody changed it since. */
export const LIST_STAYS_BECAUSE = ['LIST_USED', 'LIST_CHANGED'] as const
export type ListStaysBecause = (typeof LIST_STAYS_BECAUSE)[number]

/** Tables by what they mean to the person (the model's name). A table that is in none of them is OTHER: it holds the product too. */
const MEANS: readonly (readonly [Exclude<StaysBecause, 'IN_USE' | 'ADDED' | 'OTHER'>, RegExp])[] = [
  ['ORDER', /^(SalesOrder|Quote|Inquiry|PortalOrderRequest|OrderLineAsk|OrderChangeRequest|Return|Complaint|ServiceCase|Repair)/],
  ['PRICE', /^(PriceList|AgreedPrice|MoqRule|SizeSurcharge|CustomerRequirement)/],
  ['WORK', /^(WorkOrder|PlannedWorkOrder|SampleRound|SampleSwatch|PurchaseOrder|Item|GarmentDowngrade|FirstPiece|WorkInstruction|ProductionControl|Nonconformance|PieceRate)/],
  ['PAPER', /^(LabelTemplate|Certificate|ComplianceDocument|TechnicalFile|GeneratedDocument|ClaimUse|Ppe|ProductSafety|AuthorityRequest|EconomicOperator|Sustainability|TypeChangeReview|AccidentLog|Recall)/],
  ['MATERIALS', /^(Bom|Routing|StyleRoute|Protector|PatternPiece|MeasurementSpec|CostSheet|StyleOtherCost|StyleCuttingLoss|LeatherCost|ClickingDie|StyleOptionGroup|SizeWeight|Packaging|Prepack|AqlProfile)/],
  ['PICTURE', /^(StyleImage|StyleArtwork|StyleRevisionFile|StoredFile)$/],
  ['NOTE', /^(Thread|Task|Reminder|StyleText|ChangeRequest|ChangeOrder|ApprovalRequest)/],
]

const meansOf = (table: string): StaysBecause => MEANS.find(([, pattern]) => pattern.test(table))?.[0] ?? 'OTHER'

/**
 * What keeps everything an import added to a product that was there before it: a use that can name any size or colour of it. The others (its price,
 * its materials, its pictures, a note) keep only the colour or the size they name.
 */
export const holdsParts = (why: StaysBecause | null): boolean => why !== null && ['IN_USE', 'ORDER', 'WORK', 'PAPER', 'OTHER'].includes(why)

/** What keeps a product, or null: nobody uses it. */
export function staysBecause(facts: { readonly inUse: boolean; readonly tables: readonly string[]; readonly addedByAnother: boolean }): StaysBecause | null {
  const found = new Set<StaysBecause>([...(facts.inUse ? (['IN_USE'] as const) : []), ...facts.tables.map(meansOf), ...(facts.addedByAnother ? (['ADDED'] as const) : [])])
  return STAYS_BECAUSE.find((why) => found.has(why)) ?? null
}

const TAIL = 7
const tailOf = (recordId: string): string => recordId.replaceAll('-', '').slice(-TAIL).toUpperCase()

/** The code a record that was put away keeps: its own as far as it fits, and an end of its id. No other record can want it. */
export function awayCode(code: string, recordId: string, longest: number): string {
  return `${code.slice(0, longest - TAIL - 1).replace(/[^A-Z0-9]+$/, '')}-${tailOf(recordId)}`
}

export const isAwayCode = (code: string, recordId: string): boolean => code.endsWith(`-${tailOf(recordId)}`)

/** The names said before the press; the rest is counted. */
export const TAKE_BACK_NAMES = 200

const named = output({ id: id(), code: z.string(), name: z.string() })

/**
 * Why something does not come back now: another record has its code, an SKU or a barcode; the product it was added to is in use, or is away itself; or
 * (PART_AWAY) the colour or the size of a cell is away with another import. It stays known, and comes when it can.
 */
export const LOST_BECAUSE = ['CODE_TAKEN', 'IN_USE', 'PRODUCT_AWAY', 'PART_AWAY'] as const
export type LostBecause = (typeof LOST_BECAUSE)[number]

/** READY: something goes with a press. NOTHING: nobody can take anything of it back (all of it is used, or gone). TAKEN: it was taken back. */
export const TAKE_BACK_STATES = ['READY', 'NOTHING', 'TAKEN'] as const

export const takeBackView = output({
  state: z.enum(TAKE_BACK_STATES),
  /** This person may take it back and bring it back. */
  may: z.boolean(),
  /** When it was taken back (TAKEN). */
  at: instant().nullable(),
  /** What goes with the press; of a TAKEN one, what is away now and comes back with the press. */
  products: z.number().int().min(0),
  lists: z.number().int().min(0),
  /** SKUs that were added to products which were there before: only these go of them. */
  skus: z.number().int().min(0),
  /** Colours and sizes that were added to such products. */
  options: z.number().int().min(0),
  names: z.array(named),
  /** Of what goes: products somebody changed by hand since; that work comes back only with them. */
  changed: z.array(named),
  changedCount: z.number().int().min(0),
  /** What stays, each with why. PART: of a product that was there before, `count` SKUs that the import added. */
  stays: z.array(output({ kind: z.enum(['PRODUCT', 'PART', 'LIST']), id: id(), code: z.string(), name: z.string(), count: z.number().int().min(0).optional(), why: z.enum([...STAYS_BECAUSE, ...LIST_STAYS_BECAUSE]) })),
  staysCount: z.number().int().min(0),
  /** The other way, for a part of it. TAKEN: what stayed then and can go now, for nobody uses it any more. Else: what could not come back then, and can now. */
  rest: output({ products: z.number().int().min(0), lists: z.number().int().min(0), skus: z.number().int().min(0), options: z.number().int().min(0) }).nullable(),
  /** What is away and cannot come back now, each with why. */
  lost: z.array(named.extend({ why: z.enum(LOST_BECAUSE) })),
})
export type TakeBackView = z.infer<typeof takeBackView>
