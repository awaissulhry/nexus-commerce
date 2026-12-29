import type { Issue } from '@nexus/factory-domain/core/errors'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import type { CellValue } from '@nexus/factory-domain/imports/cells'
import { importerRegistry, type ExistingRecord, type Importer, type ImportNote, type ImporterRegistry, type RecordValues, type RowIssue, type RowValues } from '@nexus/factory-domain/imports/importer'
import type { TakeBackView } from '@nexus/factory-domain/imports/take-back'
import type { TakenBack } from './taken-back'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTools, CommandTx } from '../../core/command'
import { locationsImportAdapter } from '../../modules/inventory/locations/importer'
import { partiesImportAdapter } from '../../modules/parties/importer'
import { openingStockImportAdapter } from '../../modules/inventory/opening/importer'
import { materialsImportAdapter } from '../../modules/product/materials/importer'
// W2a (B-W2a-09): the BOM lines of styles' drafts and the operation library.
import { bomImportAdapter } from '../../modules/product/bom/importer'
import { operationsImportAdapter } from '../../modules/product/operations/importer'
// W2a (B-W2a-31): a tannery's hide list, received as one goods receipt.
import { hideListImportAdapter } from '../../modules/inventory/receipts/hide-list'
// W2b (B-W2b-25): the machine register of Plant.
import { machinesImportAdapter } from '../../modules/plant/machines/import'
// W2b (B-W2b-20): how each site plans each item and colour (Planning settings › Item parameters).
import { itemParametersImportAdapter } from '../../modules/planning/settings/importer'
// W2b (B-W2b-26): the employees, from the payroll provider's export or a CSV (People › Employees › Import).
import { employeesImportAdapter } from './importers/employees'
// W2b (B-W2b-190): a customer's order sheet, read by the portal's dry run (never an office import job).
import { portalOrderLinesImportAdapter } from '../../modules/sales/portal-ordering/importer'
// W2b (B-W2b-182): a tannery's packing list mailed instead of sent in the portal, onto its sent ship notice.
import { packingListImportAdapter } from '../../modules/purchasing/ship-notices/importer'
// W2b (B-W2b-209): a Nexus Commerce product export starts draft styles (the file only: nothing reads or writes Commerce).
import { commerceStylesImportAdapter } from '../../modules/product/commerce-import/importer'
// W2b (B-W2b-224): the point of measure library and grade rule steps (Products › Sizes & measurements › Import).
import { pointsOfMeasureImportAdapter } from '../../modules/product/measures/importer'
import { gradeRulesImportAdapter } from '../../modules/product/grading/importer'
// W2b (B-W2b-250): the restricted substance list and the rules over it (an AFIRM RSL, the ECHA Candidate List, a brand's RSL).
import { substanceRulesImportAdapter, substancesImportAdapter } from '../../modules/compliance/substances/importer'
// W2b (B-W2b-311): a supplier's price list (Purchasing › Supplier › Items & prices › Import price list).
import { supplierPricesImportAdapter } from '../../modules/purchasing/suppliers-depth/import-prices'
// W2b (B-W2b-325): the prices of price lists (Sales › Price lists › Import prices), into each list's draft version.
import { priceListImportAdapter } from '../../modules/sales/pricing-depth/importer'
// W2b (B-W2b-303): sales orders typed in a sheet (Sales › Orders › Import orders), one order per order reference.
import { orderImportAdapter } from '../../modules/sales/order-import/importer'
// W2b (B-W2b-421): the custom values of each record type that takes custom fields (one row per record and field).
import { CUSTOM_VALUE_IMPORT_ADAPTERS } from '../fields/importer'

/**
 * The importers this process runs (plan A1 W0-22; feature PLT-176): each is an importer of factory-domain (its columns,
 * key and plan, pure) with its adapter here, the two things that touch records:
 *
 *   load(client, keys, scope)    the records the keys find, in the job's company (null: tenant-wide), with their current
 *                                values of the importer's columns (key columns included, in the JSON kinds the cells
 *                                parse to: decimals and dates as strings). Read only: the dry run runs it in a READ ONLY
 *                                transaction, so a dry run cannot write a business row even by mistake; the apply runs
 *                                it again inside each batch's transaction, to check every row against the record as it
 *                                is then.
 *   write(tools, row, scope)     writes ONE planned row inside the batch's command(): CREATE gets every given value,
 *                                UPDATE only the values that change (and the record's id); it records its audit row
 *                                (money in before/after marked with markMoney, or with markValues of the domain) and
 *                                its events through `tools`, and answers the record's id. A throw rolls the whole batch
 *                                back (the job stops as FAILED and can be applied again).
 *
 * `permission` is what writing those records needs (`parties.manage`), `viewPermission` what seeing them needs
 * (`parties.view`): imports.run and imports.apply also need `permission`, and imports.view also needs `viewPermission`,
 * each checked with can() against the job's company. imports.* alone never reaches a record.
 *
 * `authorize(actor, job, columns)` (optional) is what the importer asks of a person beyond that: the issues it answers
 * (empty: allowed) refuse the job. The engine calls it at the start (the person who starts it; the columns the mapping
 * names), in the dry run (that person again, with the roles they hold then; the columns the sheet maps: the job fails
 * with the issues) and at the apply (the person who applies; checked again there). It only adds refusals: the engine's
 * own checks (can(), the money grains of mapped columns) run first and always.
 *
 * `check(client, rows, scope, actor)` (optional) is what a row needs of the database beyond its own cells: the records
 * it names (a site, a material, a location, a file) and the rules they bring. It answers one list of issues per row (in
 * the order given; empty: fine). The dry run calls it in the same read-only transaction as `load`, for every row whose
 * cells parsed, with the person who started the job: a row with issues is an ERROR with them, so the review shows each
 * row's problems before anything is written. Each apply batch calls it again inside its command, with the person who
 * applies: a row that has issues then is SKIPPED as changed since the dry run, never written. Like `load`, it never
 * writes. owr-b-67 (BLOCKS.md A7): an issue with `overridable: true` and a `code` is a WARNING, not a refusal: the row is planned
 * and carries it, and the apply writes it only under the job's override ("Import anyway…", worker.ts); else SKIPPED needs_override.
 *
 * A module adds its importer to IMPORTERS below (one line, like the worker's HANDLERS); tests set their own with
 * useImporters(). W0 brings the engine only: no business importer.
 */

export interface ImportScope {
  /** The job's company; null for tenant-wide master data. */
  readonly companyId: string | null
  /** The apply: what the check settled stands in the rows (`settle`), so nothing is chosen again. */
  readonly applying?: true
}

/** A row as the adapter's `check` reads it: its key columns' values and every value it gives. */
export interface CheckRow {
  /** The row's number in the sheet (the header is row 1). */
  readonly rowNumber: number
  readonly key: Readonly<Record<string, CellValue>>
  /** The values it gives (in the apply: as planned: every value of a new record, the changed ones of an update). */
  readonly values: RowValues
}

/** A planned row as the adapter writes it. */
export interface WriteRow {
  readonly action: 'CREATE' | 'UPDATE'
  /** The key columns' values. */
  readonly key: Readonly<Record<string, CellValue>>
  /** UPDATE: the record the dry run found (and the apply found again). */
  readonly recordId: string | null
  /** UPDATE: what the changed columns hold now. */
  readonly before: RecordValues
  /** CREATE: every given value; UPDATE: the new values of the changed columns. */
  readonly values: RowValues
}

export interface ImportAdapter {
  readonly importer: Importer
  readonly permission: Permission
  readonly viewPermission: Permission
  /** Its records name no customer: a person kept to some customers may also see a plan a colleague made (./who.ts). Left out: they may not. */
  readonly namesNoCustomer?: true
  /** Refusals beyond the engine's checks (see above); empty: allowed. */
  readonly authorize?: (actor: Actor, job: ImportScope, columns: readonly string[]) => readonly Issue[]
  /** Per-row problems that need the database (see above): one list per row, in order. */
  readonly check?: (client: CommandTx, rows: readonly CheckRow[], scope: ImportScope, actor: Actor) => Promise<readonly (readonly RowIssue[])[]>
  /** What the check chose for a row, by its number (after `check`, of the same client): the row's values as they are planned, shown and written. */
  readonly settle?: (client: CommandTx, rows: readonly CheckRow[]) => ReadonlyMap<number, RowValues>
  /** What the check found that the import settles by itself, and what does not come (after the plan; `client`: the one of `check`, only to find what it kept; `rows`: every row of the sheet): said before it starts. */
  readonly notes?: (client: CommandTx, rows: readonly { readonly values: RowValues; readonly refused: boolean }[]) => readonly ImportNote[]
  load(client: CommandTx, keys: readonly Readonly<Record<string, CellValue>>[], scope: ImportScope): Promise<readonly ExistingRecord[]>
  write(tools: CommandTools, row: WriteRow, scope: ImportScope): Promise<{ readonly recordId: string }>
  /** An import of it can be taken back once it was written (./take-back.ts). Left out: it cannot. */
  readonly takeBack?: TakeBack
}

/** An import whose records are asked for: who asks was let in to it before (./take-back.ts, the question of getImport), so the adapter never opens an import by its id. */
export interface WrittenImport {
  readonly id: string
  /** The records its rows wrote. */
  readonly records: readonly string[]
}

/** What the adapter of an import answers for "Take this import back"; the engine asks the rights, keeps the record of it and says when. */
export interface TakeBack {
  /** What goes and what stays, as it is now. */
  look(client: Reader, job: WrittenImport): Promise<TakeBackLook>
  /** What was taken back, and what of it cannot come again. */
  lookAway(client: Reader, job: WrittenImport, taken: TakenBack): Promise<TakeBackLook>
  /** Puts away what nobody uses, as it is now (locked first), with its rows in the history. Answers what it did, and what `bring` needs of this and of the takings before it (`taken`). */
  take(tools: CommandTools, job: WrittenImport, taken: TakenBack | null): Promise<{ readonly look: TakeBackLook; readonly kept: unknown }>
  /** Brings back what was put away, with its codes; what cannot come stays away and is named. `kept`: what is away still, or null. */
  bring(tools: CommandTools, job: WrittenImport, taken: TakenBack): Promise<{ readonly look: TakeBackLook; readonly kept: unknown }>
}
export type TakeBackLook = Omit<TakeBackView, 'state' | 'may' | 'at' | 'rest'>
type Reader = FactoryClient | CommandTx

/** Declares an importer's adapter (identity, for the types). */
export const defineImportAdapter = (adapter: ImportAdapter): ImportAdapter => Object.freeze({ ...adapter })

/** The process's importers. Each module that brings an importer adds its adapter here. */
export const IMPORTERS: readonly ImportAdapter[] = Object.freeze([
  materialsImportAdapter,
  locationsImportAdapter,
  partiesImportAdapter,
  openingStockImportAdapter,
  bomImportAdapter,
  operationsImportAdapter,
  hideListImportAdapter,
  machinesImportAdapter,
  itemParametersImportAdapter,
  // B-W2b-26
  employeesImportAdapter,
  // B-W2b-190
  portalOrderLinesImportAdapter,
  // B-W2b-182
  packingListImportAdapter,
  // B-W2b-209
  commerceStylesImportAdapter,
  // B-W2b-224
  pointsOfMeasureImportAdapter,
  gradeRulesImportAdapter,
  // B-W2b-250
  substancesImportAdapter,
  substanceRulesImportAdapter,
  // B-W2b-311
  supplierPricesImportAdapter,
  // B-W2b-325
  priceListImportAdapter,
  // B-W2b-303
  orderImportAdapter,
  // B-W2b-421
  ...CUSTOM_VALUE_IMPORT_ADAPTERS,
])

let configured: ImporterRegistry<ImportAdapter> | undefined
let fromList: ImporterRegistry<ImportAdapter> | undefined

/** Sets the importers (tests); undefined goes back to IMPORTERS. */
export function useImporters(adapters: readonly ImportAdapter[] | undefined): void {
  configured = adapters ? importerRegistry(adapters) : undefined
}

export function processImporters(): ImporterRegistry<ImportAdapter> {
  return configured ?? (fromList ??= importerRegistry(IMPORTERS))
}
