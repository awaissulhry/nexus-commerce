import type { PanelRead } from '../../../../record-panels/model'
import type { ReadPictures } from '../../../../lib/record-picture/cache' // owr-s5-f5a (rows 7 + 9)
import type { Assignable, TaskDraft, TaskMade } from '../../../../record-panels/tasks/model'
import type { WizardActions } from '../../../admin/import/view/ImportWizard'
import type {
  BomExportFormat,
  BomLineInput,
  BomView,
  BrandRow,
  ColourRow,
  ColourwayInput,
  CostDiffView,
  CostSheetView,
  LabelTemplateRow,
  LeathersView,
  FoundMaterial,
  MaterialView,
  ProductRow,
  RouteSummaryStep,
  RoutingView,
  ScaleRow,
  StyleComplianceView,
  StyleOrders,
  StyleTypeChanges,
  StepPatch,
  StylePatch,
  StyleView,
  SubcontractPatch,
  WorkshopRow,
} from '../api'
import type { DuplicateModel } from '../duplicate/duplicate-model'
import type { DuplicateActions } from '../duplicate/view/DuplicateDialog'
import type { SheetImport } from '../import/sheet-import'
import type { Grains, StyleAbilities, StyleTab } from '../model'
import type { PiecesActions, PiecesModel } from './pieces/pieces-model'
import type { StyleMaterialApprovals } from '../compliance/materials'
import type { StyleComposition } from '../compliance/composition'
import type { PrepacksActions, PrepacksModel } from './prepacks/prepacks-model'
import type { ProtectorsActions, ProtectorsModel } from './protectors/protectors-model'
// B-W2b-236: Overview & variants › Sketches and pictures; Patterns › Pattern files (B-TH-261: the tab names).
import type { GalleryActions, GalleryModel } from './gallery/gallery-model'
import type { DepthPart } from './overview/model' // owr-s4-14b
import type { GateSummaryRow } from './overview/api' // owr-s4-14b
import type { GateView } from '../release/api' // owr-s4-14b
import type { PatternsActions, PatternsModel } from './files-w2b/patterns-model'
// B-W2b-235: the routing in depth (Operations tab).
import type { RoutingDepthActions, RoutingDepthModel } from '../routing/depth/model'
// B-W2b-241: the BOM in depth (Materials (BOM) tab).
import type { BomDepthActions, BomDepthModel } from '../bom/depth/model'
// B-W2b-240: Sizes & measurements › Measurement spec.
import type { SpecActions, SpecModel } from './spec/spec-model'
// B-W2b-245: Versions & changes (the tab, Compare revisions) and the Release modal on the release gate.
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import type { NewThing } from '../../materials/quick/model'
import type { VersionsActions, VersionsModel } from '../versions/model'
// owr-s4-8 (G4): Versions & changes › Changes asked (read, ask, mark as done; sales too).
import type { AsksActions, AsksModel } from '../versions/asks-model'
// owr-s4-14b item 14: Versions & changes › What changed (the product history read).
import type { HistoryActions, HistoryModel } from '../versions/history-model'
import type { ReleaseActions, ReleaseModel } from '../release/use-release'

/** The style itself: read, or why not. */
export type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: string } | { status: 'not_found' } | { status: 'forbidden' }

/** A part of the studio (the BOM, the routing, the cost sheet, the compliance tab): each loads and fails alone. */
export type Part<T> = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; problem: string }

export interface SaveState {
  state: 'idle' | 'saving' | 'saved' | 'failed'
  at: string | null
}

export interface StyleNotice {
  key: string
  tone: 'info' | 'success' | 'warning' | 'danger'
  params?: Record<string, string | number>
}

export type BomViewMode = 'lines' | 'sizes' | 'colours' | /* B-W2b-241: the sub-assembly tree */ 'tree'

/** The pop-ups of the studio (one at a time). */
export type StyleDialog =
  | { kind: 'release' }
  | { kind: 'startRevision' }
  | { kind: 'abandon' }
  | { kind: 'archive' }
  | { kind: 'colourway'; colourwayId: string | null }
  | { kind: 'generate' }
  /** owb-pd-lm15: a new line may start with a search typed in the list (`query`), or a leather picked in Main material (`itemId`, `main`). */
  | { kind: 'bomLine'; lineId: string | null; query?: string; itemId?: string; main?: boolean }
  | { kind: 'removeLine'; lineId: string }
  /** W2a: a routing step's subcontract details (design pop:styles.opDrawer "Subcontract details"). */
  | { kind: 'subcontract'; stepId: string }
  | { kind: 'upload'; documentKind: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION'; language: string }
  /** W2a (B-W2a-66): a task for Compliance about a change that may need the notified body. */
  | { kind: 'tellCompliance'; certificateId: string }

export interface SearchState<T> {
  query: string
  results: T[] | null
  problem: string | null
}

export interface StyleRecordViewModel {
  /** What left already with a paper that was taken back or replaced here: the whole sentence. */
  readonly wentOut?: string | null
  /** `/w/<company>`. */
  prefix: string
  tab: StyleTab
  can: StyleAbilities
  grains: Grains
  /** The company the page works in (a tenant-wide style's cost sheet is priced for it). */
  companyId: string | null
  /** owr-s4-11 (look SP-19): the factory's name — Compliance › Label "Made by" (the design draws the factory that makes it). */
  factoryName?: string | null
  style: Loaded<StyleView>
  /** The revision in view (`?rev=`, else the draft, else the released one). */
  revisionId: string | null
  bom: Part<BomView>
  routing: Part<RoutingView>
  cost: Part<CostSheetView>
  /** The draft's cost against the released revision's (the strip's change), when both exist. */
  costCompare: CostDiffView | null
  compliance: Part<StyleComplianceView>
  /** W2a (B-W2a-66): what the revision changes against the certified type, per covering certificate. */
  typeChanges: Part<StyleTypeChanges>
  /** W2a: the people a "Tell Compliance" task may be given to (while that dialog is open). */
  taskPeople: PanelRead<readonly Assignable[]> | null
  libraries: {
    scales: ScaleRow[] | null
    colours: ColourRow[] | null
    brands: BrandRow[] | null
    labels: LabelTemplateRow[] | null
    /** W2a: the workshops a step may name (parties.view; null while unread or without the right). */
    workshops: WorkshopRow[] | null
  }
  /** The materials of the BOM's colour-dependent lines (their colours fill the colour grid's choices). */
  materials: Record<string, MaterialView | null>
  materialSearch: SearchState<FoundMaterial>
  /** Materials found by who does not read the library: name, code, units and colours are all there is of one. */
  picked?: Readonly<Record<string, FoundMaterial>>
  /** What the library's leathers are, for the picks of a new one; null: not asked, or not answered. */
  leatherFacts?: LeatherFacts | null
  bomView: BomViewMode
  /** The Cost tab's cell (a colourway and a size). */
  costCell: { colourwayId: string; size: string } | null
  save: SaveState
  dialog: StyleDialog | null
  busy: boolean
  notice: StyleNotice | null
  /** Someone else changed the style while this page holds unsaved work. */
  changed: { at: string } | null
  // ---- B-TH-261: the person (RecordFrame remembers the thread's width per person and record type) and the request the style
  // draft was made from (GET /sales/inquiries/source?styleId=, read only with sales.inquiries.view; null: none or not read).
  personId?: string | null
  madeFrom?: { inquiryId: string; number: string } | null
  /** Products › Development › Projects: "Start a project" with this style linked (threads.read reads projects, projects.manage makes one). */
  projects?: { view: boolean; manage: boolean }
  // ---- end B-TH-261
  /** The fields the last refused write named (`hsCode`, `body/netMassKg` …), for a form to point at. */
  refused?: string[]
  /** W2a: Duplicate style (the band's ⋯). */
  duplicate: DuplicateModel | null
  /** W2a: Import BOM (the BOM tab's toolbar; importer `product.bom`). */
  bomImport: SheetImport | null
  /** W2a: an export of the BOM being made (its format). */
  exporting?: BomExportFormat | null
  /** B-W2b-95: the Patterns tab's Pattern pieces (absent: not read, like idle). */
  pieces?: PiecesModel
  /** B-W2b-238: Compliance › Material checks — the approvals of the revision's materials (absent: not read). */
  materialApprovals?: StyleMaterialApprovals
  /** B-W2b-270: Compliance › Garment label › Composition computed from the BOM (absent: not read). */
  composition?: StyleComposition
  /** B-W2b-233: the Sizes & measurements tab's Prepacks and Protector placement (absent: not read, like idle). */
  prepacks?: PrepacksModel
  protectors?: ProtectorsModel
  /** B-W2b-236: Overview & variants › Sketches and pictures and Patterns › Pattern files (absent: not read, like idle). */
  gallery?: GalleryModel
  patternFiles?: PatternsModel
  /** B-W2b-235: the Operations tab's routing in depth — times, sizes, variants, checkpoints, settings (absent: not read). */
  routingDepth?: RoutingDepthModel
  /** B-W2b-241: the Materials (BOM) tab in depth — structure, check, alternates, supply, options (absent: not read). */
  bomDepth?: BomDepthModel
  /** B-W2b-240: the Sizes & measurements tab's Measurement spec (absent: not read, like idle). */
  spec?: SpecModel
  /** B-W2b-261: the band's links to the style's sample rounds (sales.samples.view) and New sample request (sales.samples.manage). */
  samples?: { view: boolean; manage: boolean }
  /** B-W2b-244: the band's links to the style's changes (product.changes.view) and New change request (product.changes.request). */
  changes?: { view: boolean; request: boolean }
  /** B-W2b-245: the Versions & changes tab and Compare revisions (absent: not in the role). */
  versions?: VersionsModel
  /** B-W2b-245: the Release modal on B-W2b-231's gate while it is open (absent: W1's release check). */
  release?: ReleaseModel
  /** owr-s4-8: Versions & changes › Changes asked — the style's asks, the field, the last write (absent: not read). */
  asks?: AsksModel
  /** owr-s4-14b item 14: Versions & changes › What changed — the product's history and its people (absent: not read). */
  history?: HistoryModel
  /** Design cases: the identity form already being edited. */
  identityDraft?: StylePatch
  /** Design cases: the range card already being edited. */
  rangeDraft?: { sizeScaleId: string; sizes: string[]; baseSize: string | null }
  /** Design cases: a BOM line already chosen in the add dialog. */
  lineDraft?: { material: MaterialView }
  /**
   * owr-s4-6 (C9; prototype mat.js:49 "Main material"): the product's leathers (GET …/leathers: the ones the customer can pick, the main one
   * first, and the library's choices — the chips); absent: not read.
   */
  leathers?: Part<LeathersView>
  // ---- owb-pd4 (steps 4.2–4.4; owb-pd-server § Shape pd1) ----
  /** "How it is made": the route of the revision as departments, no minutes (GET style's routeSummary); null: none yet, or an API before pd1. */
  routeSummary?: RouteSummaryStep[] | null
  /** The open order lines of the product (Where it is used, the riders' sheets); absent: no orders read in the person's role. */
  orders?: Part<StyleOrders>
  /** What it costs for every customer today, and whether this reader may type the first price; absent: not read (no price right). */
  everyone?: { readonly price: string | null; /** Beside it, some colours or days have one of their own. */ readonly others?: boolean; readonly currency: string; readonly listHref: string | null; readonly priced: boolean; /** Some customers have a list of their own that never reads this price. */ readonly notAll?: boolean; /** Customers with a price of their own in their own list: the first ones, and how many more. */ readonly own?: readonly { readonly id: string; readonly name: string; readonly price: string | null; readonly others?: boolean }[]; readonly ownMore?: number }
  /** The product's own list row (its agreed price range: price grain); absent: not read (no price grain). */
  agreed?: Part<ProductRow | null>
  /** owb-pd5 (step 5.2): the released revision's BOM while a draft's Materials show (the CE re-check); idle otherwise. */
  releasedBom?: Part<BomView>
  /** The person may open the orders (orders.view, or the designer's own orders): the order links are drawn. */
  ordersOpen?: boolean
  /**
   * owr-s5-f5a (PRODUCTS rows 7 + 9; prototype prod.js:80 = mat.js:60 `orderPic`): the page's batch read of the orders' pictures (the ONE
   * picture part's walled routes); absent or null: the order rows draw the product's picture.
   */
  orderPictures?: ReadPictures | null
  // ---- end owb-pd4
  /**
   * owr-s4-14b (look SP-1 c / C4; design prod.js:35 prodGaps, :64 the band, :84 Before release): the release gate summed up for this
   * product (product.styles.view, read on every tab) — the band and the Overview read "n things before release" from it through the ONE
   * count (list-model thingsBeforeRelease), as the list does; absent / idle: not read.
   */
  gateSummary?: DepthPart<GateSummaryRow | null>
  /** owr-s4-14b (look C4): the newest draft's gate in detail while the Overview shows (product.bom.view): its blockers are the rows. */
  gateDetail?: Part<GateView>
}

export interface StyleRecordActions {
  /** "What does it cost?", for who types prices, while it has no price for every customer. */
  onTypePrice?: () => void
  onRetry?: () => void
  onReload?: () => void
  onDialog?: (dialog: StyleDialog | null) => void
  onDismissNotice?: () => void
  onRevision?: (revisionId: string) => void
  // identity and range
  onSaveIdentity?: (patch: StylePatch) => Promise<boolean>
  /** owr-s4-eb: a frozen range ("Change anyway", F10 W4) is asked by the record's DoItAnywayWindow from the server's answer. */
  onSaveRange?: (range: { sizeScaleId: string; sizes: string[]; baseSize: string | null }) => Promise<boolean>
  // colourways and SKUs
  onColourway?: (input: ColourwayInput, colourwayId: string | null) => Promise<boolean>
  onColourwayStatus?: (colourwayId: string, status: 'ACTIVE' | 'ARCHIVED') => void
  onGenerate?: () => Promise<boolean>
  onSkus?: (changes: Array<{ skuId: string; version: number; status?: 'ACTIVE' | 'ARCHIVED'; gtin?: string | null }>) => Promise<boolean>
  // revisions and the style's life
  onRelease?: (changeNote: string) => Promise<boolean>
  onStartRevision?: (changeNote: string) => Promise<boolean>
  onAbandon?: (reason: string) => Promise<boolean>
  onArchive?: (reason: string) => Promise<boolean>
  onReactivate?: () => void
  // BOM
  onBomView?: (view: BomViewMode) => void
  onMaterialQuery?: (query: string) => void
  onLoadMaterial?: (itemId: string) => void
  /** The material a search did not find, made in the window that searched it: its id, or why not (a key). */
  /** Leather is being made: what the library's leathers are is asked, once. */
  onLeatherFacts?: () => void
  onNewMaterial?: (thing: NewThing) => Promise<{ readonly id: string } | { readonly problem: string }>
  onAddLine?: (input: BomLineInput & { itemId: string }) => Promise<boolean>
  onEditLine?: (lineId: string, input: BomLineInput) => Promise<boolean>
  onRemoveLine?: (lineId: string) => Promise<boolean>
  onLineSizes?: (lineId: string, sizes: Array<{ size: string; qty: string | null }>) => void
  onLineColours?: (lineId: string, colours: Array<{ colourwayId: string; itemColourId: string | null }>) => void
  onHideYield?: (pct: string | null) => Promise<boolean>
  // routing
  onStep?: (stepId: string, patch: StepPatch) => Promise<boolean>
  /** W2a: a step's subcontract details; null takes it back in-house. */
  onSubcontract?: (stepId: string, subcontract: SubcontractPatch | null) => Promise<boolean>
  onLoadWorkshops?: () => void
  // cost
  onCostCell?: (cell: { colourwayId: string; size: string }) => void
  // compliance
  onUpload?: (input: { kind: 'DECLARATION_OF_CONFORMITY' | 'USER_INFORMATION'; language: string; number: string | null; file: File; /** The PDF holds the declaration and the paper for the user. */ both?: boolean }) => Promise<boolean>
  onDownload?: (documentId: string, fileId: string) => void
  /** A wrong signed paper taken back: it opens nothing any more; the file is kept. */
  onTakeBackPaper?: (documentId: string, fileId: string) => void
  onPutBackPaper?: (documentId: string, fileId: string) => void
  /** The window that adds the missing papers. */
  onAddPapers?: () => void
  onAssignLabel?: (templateId: string | null) => Promise<boolean>
  /** W2a: the task for Compliance (resolves true when it was made). */
  onTellCompliance?: (draft: TaskDraft, key: string) => Promise<TaskMade>
  // W2a
  onDuplicate?: () => void
  duplicate?: DuplicateActions
  onImportBom?: () => void
  bomImport?: WizardActions
  onExportBom?: (format: BomExportFormat) => void
  onGarmentTracking?: (tracking: StyleView['garmentTracking']) => Promise<boolean>
  /** B-W2b-95: the Pattern pieces section. */
  pieces?: PiecesActions
  /** B-W2b-238: read the revision's material approvals again after a failed read. */
  onRetryMaterialApprovals?: () => void
  /** B-W2b-270: read the composition computed from the BOM again. */
  onRetryComposition?: () => void
  /** B-W2b-233: the Prepacks and Protector placement sections. */
  prepacks?: PrepacksActions
  protectors?: ProtectorsActions
  /** B-W2b-236: the Sketches and pictures and Pattern files sections. */
  gallery?: GalleryActions
  patternFiles?: PatternsActions
  /** B-W2b-235: the routing in depth. */
  routingDepth?: RoutingDepthActions
  /** B-W2b-241: the BOM in depth. */
  bomDepth?: BomDepthActions
  /** B-W2b-240: the Measurement spec. */
  spec?: SpecActions
  /** B-W2b-245: the Versions & changes tab and the Release modal on the gate. */
  versions?: VersionsActions
  release?: ReleaseActions
  /** owr-s4-8: Changes asked — type, ask for the change, mark as done, read again. */
  asks?: AsksActions
  /** owr-s4-14b item 14: What changed › Try again. */
  history?: HistoryActions
  /** owb-pd4: read the open orders (Where it is used, the riders' sheets) again after a failed read. */
  onRetryOrders?: () => void
  /** owr-s4-6 (C4): "Product sheet (PDF)" / "Download the sheet" — the API's PDF of the revision in view, saved at once. */
  onSheet?: () => void
  /** owr-s4-6 (C9): the product's leathers, all at once (a chip pressed adds one, a pressed one takes it out; the main one stays). */
  onLeathers?: (itemIds: readonly string[]) => Promise<boolean>
  /** owr-s4-6 (C6): the material's own wait in days, typed in the Materials row (null clears it) — for every product. */
  onMaterialWait?: (material: { id: string; version: number }, days: number | null) => Promise<boolean>
  /** owr-s4-6 (C6): the material's price per unit, typed in the Materials row — for every product. */
  onMaterialCost?: (material: { id: string; version: number }, standardCost: string) => Promise<boolean>
  /** owr-s5-f5 (PRODUCTS row 8; prototype mat.js:75): "It is checked" — the CE marks of the draft in view, checked. */
  onCeChecked?: (marks: readonly string[]) => Promise<boolean>
}
