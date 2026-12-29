import type { Tone } from '@nexus/ui/primitives'
import { nextGroup } from '@nexus/factory-domain/product/routing/parallel'
import { ROUTING_BLOCKERS, ROUTING_ISSUE_CODES } from '@nexus/factory-domain/product/routing/rules'
import type { BomView, CostCell, CostSheetView, MissingInput, RoutingStep, RoutingView, StyleComplianceView, StyleRow, StyleView } from './api'
import { formatMoney } from '../../../lib/i18n/format'
import { SERVER_DAY_ZONE } from '../../../lib/i18n/clock'
import { sizedCsv } from '../../../lib/size'

/**
 * The Styles list and the Style studio's rules, pure (SCR-040 … SCR-045): who may do what (permissions and money
 * grains), the studio's tabs and the revision in view, the list's saved filters, what a change of the size range does
 * to the SKUs, the release check in this app's words (never the API's English), the decimals people type, money and
 * minutes as they read them. The screens and the containers use these; the tests hold them.
 */

// ---- who may do what --------------------------------------------------------------------------------------------------

/** Money grains (A1 §2.6): cost hides every cost figure, margin every margin; a production manager sees no cost. */
export interface Grains {
  cost: boolean
  price: boolean
  margin: boolean
}

export function grainsOf(permissions: readonly string[]): Grains {
  const held = new Set(permissions)
  return { cost: held.has('money.cost'), price: held.has('money.price'), margin: held.has('money.margin') }
}

export interface StyleAbilities {
  view: boolean
  manage: boolean
  bomView: boolean
  bomManage: boolean
  release: boolean
  /** owr-s4-ea (BLOCKS.md E1–E4): "Release as is" past the checks that may be passed (product.release.override). */
  releaseOverride?: boolean
  /** owr-s4-eb (BLOCKS.md E12): "Change anyway" past the style's edit rule (product.styles.editRule.override). */
  editRuleOverride?: boolean
  /** owr-s4-eb (BLOCKS.md E10): "Release now" past the change order that proposes the draft (product.changes.override). */
  changesOverride?: boolean
  routingView: boolean
  routingManage: boolean
  costView: boolean
  /** The Compliance AREA's reader (compliance.certificates.view): the register's links, type changes, composition, label templates. */
  complianceView: boolean
  /**
   * owb-b-f1d (the Owner's "Narrow it", 2026-11-28): the product's Compliance tab reads — its certificates and its documents — with
   * compliance.certificates.view OR product.compliance.view (Sales); the tab's links into the Compliance area stay complianceView.
   */
  complianceTab: boolean
  /** Add the product's certificate (compliance.certificates.manage). */
  certificates: boolean
  /** Upload a signed DoC or leaflet (compliance.declarations.manage and files.upload). */
  declarations: boolean
  /** A draft revision names its garment label (compliance.labels.manage). */
  labels: boolean
  materials: boolean
  brands: boolean
  thread: boolean
  /** W2a: name a routing step's workshop (the parties list, parties.view). */
  workshops: boolean
  /** W2a: load a sheet through the imports (imports.run and files.upload; applying needs imports.apply). */
  imports: boolean
  importsApply: boolean
  /** W2a: the base price list's prices beside the styles (pricelists.view; the figures still need their grain). */
  prices: boolean
  /** W2a: make a task on the style for Compliance (Changes that may need the notified body). */
  tellCompliance: boolean
  /**
   * owb-pd4 (S4 settle 6; base settle 5): the designer's right — make a product and change a DRAFT revision of it (style facts while
   * the newest revision is a draft, sizes, how to measure, protectors, pictures); never release, archive, duplicate, a price, a cost,
   * a route or a department. The server checks it; the web offers only what it lets through.
   */
  draftsEdit: boolean
  /** owr-s4-6 (C6; lead 68 answer 2): the material's own wait, typed in the Materials row (product.materials.manage). */
  materialsManage?: boolean
  /** owr-s4-6 (C6): the material's price per unit, typed in the Materials row (product.materials.cost; the cost grain too). */
  materialsCost?: boolean
  /**
   * owr-s4-14b (look W80; owr-common honest UI): every order the person may see (orders.view); false with only orders.view.own (the
   * designer: the orders she is on) — the open-order counts are then said as hers, never "no open order has this product".
   */
  ordersAll?: boolean
  /**
   * owr-s5-f5 (PRODUCTS row 8; prototype mat.js:48 + :75, the owner's "It is checked"): say the CE certificate is checked again on the
   * Materials tab (compliance.certificates.manage: the owner and the quality inspector).
   */
  ceCheck?: boolean
  /** Takes orders (orders.manage): "Order it…" on a product in use. */
  ordersTake?: boolean
}

export function abilitiesOf(permissions: readonly string[]): StyleAbilities {
  const held = new Set(permissions)
  const has = (permission: string) => held.has(permission)
  return {
    view: has('product.styles.view'),
    manage: has('product.styles.manage'),
    bomView: has('product.bom.view'),
    bomManage: has('product.bom.manage'),
    release: has('product.bom.release'),
    releaseOverride: has('product.release.override'),
    editRuleOverride: has('product.styles.editRule.override'),
    changesOverride: has('product.changes.override'),
    routingView: has('product.routing.view'),
    routingManage: has('product.routing.manage'),
    costView: has('costing.view'),
    complianceView: has('compliance.certificates.view'),
    complianceTab: has('compliance.certificates.view') || has('product.compliance.view'), // owb-b-f1d
    certificates: has('compliance.certificates.manage'),
    declarations: has('compliance.declarations.manage') && has('files.upload'),
    labels: has('compliance.labels.manage'),
    materials: has('product.materials.view'),
    brands: has('parties.view'),
    thread: has('threads.read'),
    workshops: has('parties.view'),
    imports: has('imports.run') && has('files.upload'),
    importsApply: has('imports.apply'),
    prices: has('pricelists.view'),
    // W2a (B-W2a-66): "Tell Compliance" makes a task on the style (tasks.manage, and threads.post on a record).
    tellCompliance: has('tasks.manage') && has('threads.post'),
    draftsEdit: has('product.drafts.edit'),
    materialsManage: has('product.materials.manage'), // owr-s4-6 (C6)
    materialsCost: has('product.materials.cost'), // owr-s4-6 (C6)
    ordersAll: has('orders.view'), // owr-s4-14b (W80)
    ceCheck: has('compliance.certificates.manage'), // owr-s5-f5 (row 8)
    ordersTake: has('orders.manage'),
  }
}

// ---- owb-pd4 (S4 settle 6): what a person may change on a product ------------------------------------------------------------

type RevisionState = { readonly status: 'DRAFT' | 'RELEASED' | 'OBSOLETE'; readonly revision: number }

/** The style's newest revision (the highest number), or null. */
export const newestRevision = <R extends RevisionState>(revisions: readonly R[]): R | null => [...revisions].sort((a, b) => b.revision - a.revision)[0] ?? null

/**
 * The style's own facts (name, type, season, customer, made to measure, sizes, PPE, customs): product.styles.manage; the designer
 * (product.drafts.edit) only while the newest revision is a draft. Never on an archived product.
 */
export function mayEditFacts(style: { readonly status: StyleView['status']; readonly revisions: readonly RevisionState[] }, can: Pick<StyleAbilities, 'manage' | 'draftsEdit'>): boolean {
  if (style.status === 'ARCHIVED') return false
  if (can.manage) return true
  return can.draftsEdit && newestRevision(style.revisions)?.status === 'DRAFT'
}

/**
 * owr-s4-f10 (finish walk W4; prototype prod.js:71-73 — every size chip needs a draft): how the product is sized (made to measure, the
 * range, its scale, the base size) changes only while its newest revision is a draft, or before it has one; a released revision freezes
 * it for every role, the owner too (the server refuses it as well: product/styles/styles.ts SIZE_FIELDS).
 */
export function mayEditSizes(style: { readonly status: StyleView['status']; readonly revisions: readonly RevisionState[] }, can: Pick<StyleAbilities, 'manage' | 'draftsEdit'>): boolean {
  if (!mayEditFacts(style, can)) return false
  const newest = newestRevision(style.revisions)
  return newest === null || newest.status === 'DRAFT'
}

/** owr-s4-f10 (W4 + the Owner's rule, 2026-12-04): sizes frozen by a released revision, yet this person keeps the facts: "Change anyway" with a reason. */
export function sizesFrozenFor(style: { readonly status: StyleView['status']; readonly revisions: readonly RevisionState[] }, can: Pick<StyleAbilities, 'manage' | 'draftsEdit'>): boolean {
  return mayEditFacts(style, can) && !mayEditSizes(style, can)
}

/** A revision's draft parts (the size table, how to measure, protectors): product.bom.manage, or the designer's right on a DRAFT. */
export const mayEditDraftParts = (can: Pick<StyleAbilities, 'bomManage' | 'draftsEdit'>): boolean => can.bomManage || can.draftsEdit

/** The band's ONE main button by right: use the started version · order the product in use · take an archived one back · none. */
export type BandPrimary = 'release' | 'order' | 'takeBack' | null
export function bandPrimaryOf(style: { readonly status: StyleView['status']; readonly revisions: readonly RevisionState[] }, revision: RevisionState | null, can: Pick<StyleAbilities, 'manage' | 'release' | 'ordersTake'>): BandPrimary {
  if (style.status === 'ARCHIVED') return can.manage ? 'takeBack' : null
  if (revision?.status === 'DRAFT') return can.release ? 'release' : null
  return can.ordersTake === true && style.revisions.some((entry) => entry.status === 'RELEASED') ? 'order' : null
}
/** "Start version n by hand": the full way of a change, beside the one press of "How it is made" (one started version at a time). */
export const mayStartByHand = (style: { readonly status: StyleView['status']; readonly revisions: readonly RevisionState[] }, can: Pick<StyleAbilities, 'manage' | 'bomManage' | 'draftsEdit'>): boolean =>
  style.status !== 'ARCHIVED' && !style.revisions.some((entry) => entry.status === 'DRAFT') && (can.manage || can.bomManage || can.draftsEdit)
// ---- end owb-pd4

// ---- the studio's tabs ------------------------------------------------------------------------------------------------

// ---- B-TH-261 (threads plan TH-6; the rule of picture 38, the tabs of picture 39 / 08-tabs O-PRD-STY): the style on RecordFrame —
// tabs 11 → 9. Overview and Colourways & sizes are one tab, "Overview & variants" (nothing lost: a longer page, every action kept);
// Files & patterns becomes "Patterns" (the versioned pattern files and the pattern pieces stay: they are cutting data; loose files are
// the thread's Files view); Activity goes: the style's thread docks beside every tab and its tools (Add task, Ask a partner to
// approve, Share with a partner, Followers, Remind me) live in the thread's "⋯" (R-ACT).
export type StyleTab =
  | 'overview'
  | 'sizes'
  // How it is made: the route and the materials on one page; its three parts in full are 'bom', 'routing' and 'patterns'.
  | 'made'
  // Papers: 'compliance' (certificates and labels) or 'techpack'.
  | 'papers'
  | 'bom'
  | 'routing'
  | 'cost'
  // B-W2b-243: Tech pack, the design's tab after Cost.
  | 'techpack'
  | 'compliance'
  | 'patterns'
  // B-W2b-245: Versions & changes, the design's last tab.
  | 'versions'
/**
 * The studio's tabs, in the band's order (B-W2b-233: Sizes & measurements after the overview; B-W2b-95: the pattern pieces, now
 * Patterns, before Versions & changes).
 */
export const STYLE_TABS: readonly StyleTab[] = [
  'overview',
  'sizes',
  'made',
  'papers',
  'bom',
  'routing',
  'cost',
  // B-W2b-243
  'techpack',
  'compliance',
  'patterns',
  // B-W2b-245
  'versions',
]

/**
 * Every old `?tab=` keeps working (R-8): Colourways & sizes → Overview & variants, Files & patterns → Patterns, Activity → the
 * overview (RecordFrame reads `tab=activity` and opens the thread).
 */
// owr-s2-release-too: `release` — the line rules' "open the style's release" (a quote's warning row) lands on Versions, where "Release
// more…" lives (it landed on the overview: no tab has that key).
export const MERGED_TABS: Readonly<Record<string, StyleTab>> = Object.freeze({ variants: 'overview', files: 'patterns', activity: 'overview', release: 'versions' })

export function tabOf(value: string | null | undefined): StyleTab {
  if ((STYLE_TABS as readonly string[]).includes(value ?? '')) return value as StyleTab
  // Own keys only: "constructor" or "toString" in the address land on the overview.
  return value && Object.hasOwn(MERGED_TABS, value) ? MERGED_TABS[value]! : 'overview'
}

/** The tabs with a wide grid (the SKU matrix, the measurement spec, the BOM, the cost by size): the thread takes one third under 1600 px. */
export const WIDE_TABS: readonly StyleTab[] = ['overview', 'sizes', 'made', 'bom', 'cost']
export const isWideTab = (tab: StyleTab): boolean => WIDE_TABS.includes(tab)

/** The six tabs of the page. A part has its own address too (every old link opens it) and stands under its tab. */
export const STRIP_TABS = ['overview', 'sizes', 'made', 'papers', 'cost', 'versions'] as const satisfies readonly StyleTab[]
export type StripTab = (typeof STRIP_TABS)[number]
export const PARTS_OF = Object.freeze({ made: ['routing', 'bom', 'patterns'], papers: ['compliance', 'techpack'] }) satisfies Readonly<Partial<Record<StripTab, readonly StyleTab[]>>>
/** The tab a place stands under. */
export function stripTabOf(tab: StyleTab): StripTab {
  if ((PARTS_OF.made as readonly StyleTab[]).includes(tab)) return 'made'
  if ((PARTS_OF.papers as readonly StyleTab[]).includes(tab)) return 'papers'
  return tab as StripTab
}
/** "Papers" opens on the certificates and labels; a person who may not read them gets the tech pack. */
export const placeOfTab = (tab: StyleTab, can: Pick<StyleAbilities, 'complianceTab' | 'bomView'>): StyleTab => (tab === 'papers' ? (can.complianceTab || !can.bomView ? 'compliance' : 'techpack') : tab)

/** Where the range and the colourways sit on Overview & variants: a Fix of a range or colourway problem scrolls there. */
export const VARIANTS_ANCHOR = 'style-variants'
// ---- end B-TH-261

/**
 * The tabs a person may open: a tab whose API they cannot read is not drawn (its page is absent, not empty). owb-pd4 (step 4.2; design
 * § 5q "Who", prodTabs): Cost opens only with the cost grain too (sales and the production manager read no cost); Compliance and
 * Versions & changes show to every reader of the product — without their right the tab says why (Compliance: held until the Owner's
 * rights batch; Versions: the revisions from the product's own read).
 */
export function tabsFor(can: StyleAbilities, grains: Pick<Grains, 'cost'> = { cost: true }): StyleTab[] {
  return STYLE_TABS.filter((tab) => {
    if (tab === 'bom') return can.bomView
    if (tab === 'routing') return can.routingView
    if (tab === 'made') return can.bomView
    if (tab === 'papers') return can.complianceView || can.view || can.bomView
    if (tab === 'cost') return can.costView && grains.cost
    if (tab === 'compliance') return can.complianceView || can.view
    // B-W2b-95: the pattern pieces (and B-W2b-236's pattern files) read with the BOM's right.
    if (tab === 'patterns') return can.bomView
    // B-W2b-233: Sizes & measurements opens with the style's read (its prepacks); its revision-bound sections ask the BOM's.
    if (tab === 'sizes') return can.view
    // B-W2b-243: the live tech pack reads with the BOM's right (its sections ask theirs).
    if (tab === 'techpack') return can.bomView
    // B-W2b-245: Versions & changes reads the revisions, the compare and the drift with the BOM's right (its changes ask theirs);
    // owb-pd4: a reader without it gets the revisions from the product's own read.
    if (tab === 'versions') return can.bomView || can.view
    return true
  })
}

export const REVISION_TONE: Record<StyleView['revisions'][number]['status'], Tone> = { DRAFT: 'info', RELEASED: 'success', OBSOLETE: 'neutral' }

// ---- the revision in view ---------------------------------------------------------------------------------------------

type Revision = StyleView['revisions'][number]

/**
 * The revision the studio shows: the one asked for in the address when it is the style's, else the open draft (where
 * the work happens), else the released one, else the newest. Null: the style has no revision yet.
 */
export function revisionInView(revisions: readonly Revision[], asked: string | null | undefined): Revision | null {
  if (asked) {
    const found = revisions.find((revision) => revision.id === asked)
    if (found) return found
  }
  return revisions.find((revision) => revision.status === 'DRAFT') ?? revisions.find((revision) => revision.status === 'RELEASED') ?? [...revisions].sort((a, b) => b.revision - a.revision)[0] ?? null
}

export const draftOf = (revisions: readonly Revision[]): Revision | null => revisions.find((revision) => revision.status === 'DRAFT') ?? null
export const releasedOf = (revisions: readonly Revision[]): Revision | null => revisions.find((revision) => revision.status === 'RELEASED') ?? null
export const nextRevisionNumber = (revisions: readonly Revision[]): number => revisions.reduce((top, revision) => Math.max(top, revision.revision), 0) + 1

/** `[` and `]`: the revision before or after the one in view (by number), or null at the ends. */
export function stepRevision(revisions: readonly Revision[], current: string | null, delta: -1 | 1): Revision | null {
  const sorted = [...revisions].sort((a, b) => a.revision - b.revision)
  const index = sorted.findIndex((revision) => revision.id === current)
  if (index < 0) return null
  return sorted[index + delta] ?? null
}

/** Why a new revision cannot start now (a message key), or null. */
export function startRevisionHeld(style: Pick<StyleView, 'status' | 'revisions'>, can: StyleAbilities): string | null {
  if (style.status === 'ARCHIVED') return 'held.archived'
  const draft = draftOf(style.revisions)
  if (draft) return 'held.draftOpen'
  const frozen = style.revisions.length > 0
  // owb-pd4 (S4 settle 6): the designer starts revision n too.
  if (frozen ? !(can.bomManage || can.draftsEdit) : !(can.manage || can.draftsEdit)) return 'held.noManage'
  return null
}

/** A revision's BOM, routing and label are changed only while it is a draft of a style that is not archived. */
export function editableRevision(style: Pick<StyleView, 'status'>, revision: Pick<Revision, 'status'> | null): boolean {
  return !!revision && revision.status === 'DRAFT' && style.status !== 'ARCHIVED'
}

// ---- the list (SCR-040) -----------------------------------------------------------------------------------------------

/** The list's saved filters; the tiles are the same filters (one filter model). */
export const STYLE_VIEWS = ['open', 'orders', 'drafts', 'waiting', 'active', 'archived', 'all'] as const
export type StyleListView = (typeof STYLE_VIEWS)[number]

export function viewOf(value: string | null | undefined): StyleListView {
  return (STYLE_VIEWS as readonly string[]).includes(value ?? '') ? (value as StyleListView) : 'open'
}

/**
 * The API's filter for a saved filter. owr-s4-14b (look SP-2; design prod.js:48 `draft: prodState === 'draft'`, `ready: prodState ===
 * 'ready'`, :37 a draft with no gap is ready): Drafts and Ready for release are disjoint — the drafts with things before release, the
 * drafts without (the server reads each draft's release gate).
 */
export function viewQuery(view: StyleListView): { status: 'OPEN' | 'DRAFT' | 'ACTIVE' | 'ARCHIVED' | 'ALL'; ready?: boolean; fromOrders?: boolean } {
  switch (view) {
    // "New from orders": the empty drafts that an order or the portal made.
    case 'orders':
      return { status: 'DRAFT', fromOrders: true }
    case 'drafts':
      return { status: 'DRAFT', ready: false }
    case 'waiting':
      return { status: 'DRAFT', ready: true }
    case 'active':
      return { status: 'ACTIVE' }
    case 'archived':
      return { status: 'ARCHIVED' }
    case 'all':
      return { status: 'ALL' }
    default:
      return { status: 'OPEN' }
  }
}

/** "44–60, base 52" — the range as the list shows it (sizes are in the scale's order). */
export function rangeWords(sizes: readonly string[]): string {
  if (sizes.length === 0) return ''
  return sizes.length === 1 ? sizes[0]! : `${sizes[0]}–${sizes[sizes.length - 1]}`
}

/** Rev chips: "Rev 3 released · Rev 4 draft". */
export function revisionChips(row: Pick<StyleRow, 'releasedRevision' | 'draftRevision'>): Array<{ kind: 'released' | 'draft'; revision: number }> {
  const chips: Array<{ kind: 'released' | 'draft'; revision: number }> = []
  if (row.releasedRevision !== null) chips.push({ kind: 'released', revision: row.releasedRevision })
  if (row.draftRevision !== null) chips.push({ kind: 'draft', revision: row.draftRevision })
  return chips
}

/** The CSV of the selected rows (no money: the list carries none). */
export function stylesCsv(rows: readonly StyleRow[], words: { header: readonly string[]; status: (status: StyleRow['status']) => string; type: (type: StyleRow['productType']) => string; ppe: (category: StyleRow['ppeCategory']) => string }): string {
  const cell = (value: string | number | null) => {
    const text = value === null ? '' : String(value)
    return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const lines = rows.map((row) =>
    [row.code, row.name, words.type(row.productType), row.season, row.brand?.name ?? null, words.status(row.status), row.releasedRevision, row.draftRevision, sizedCsv(row.sizes.join(' ')), sizedCsv(row.baseSize), row.colourwayCount, row.skuCount, words.ppe(row.ppeCategory), row.ppeClass].map(cell).join(','),
  )
  return [words.header.map(cell).join(','), ...lines].join('\n')
}

// ---- the size range and the SKU matrix ----------------------------------------------------------------------------------

/**
 * What a new range does to the SKUs before Apply (design: "says how many SKUs it adds or switches off"): once the matrix
 * is generated, every ACTIVE colourway gets a SKU in each size new to the range, and a size taken out has its SKUs
 * switched off (archived, never deleted). Before the matrix is generated nothing moves.
 */
export function rangeEffect(style: Pick<StyleView, 'sizes' | 'colourways' | 'matrix'>, next: readonly string[]): { added: string[]; removed: string[]; skusOn: number; skusOff: number } {
  const before = new Set(style.sizes)
  const after = new Set(next)
  const added = next.filter((size) => !before.has(size))
  const removed = style.sizes.filter((size) => !after.has(size))
  if (!style.matrix.generated) return { added, removed, skusOn: 0, skusOff: 0 }
  const active = style.colourways.filter((colourway) => colourway.status === 'ACTIVE').length
  const removedSet = new Set(removed)
  const skusOff = style.matrix.rows.reduce((sum, row) => sum + row.cells.filter((cell) => removedSet.has(cell.size) && cell.sku?.status === 'ACTIVE').length, 0)
  return { added, removed, skusOn: added.length * active, skusOff }
}

/** The range's codes put in the scale's order (a chip pressed anywhere lands in its place). */
export function inScaleOrder(codes: readonly string[], scale: readonly string[]): string[] {
  const order = new Map(scale.map((code, index) => [code, index]))
  return [...new Set(codes)].sort((a, b) => (order.get(a) ?? 1e6) - (order.get(b) ?? 1e6))
}

export interface MatrixCellState {
  colourwayId: string
  size: string
  /** on: a SKU is ACTIVE; off: archived; none: no SKU yet (generate); closed: the colourway is archived. */
  state: 'on' | 'off' | 'none' | 'closed'
  sku: StyleView['matrix']['rows'][number]['cells'][number]['sku']
}

export function matrixCells(style: Pick<StyleView, 'matrix'>): MatrixCellState[][] {
  return style.matrix.rows.map((row) =>
    row.cells.map((cell) => ({
      colourwayId: row.colourwayId,
      size: cell.size,
      state: row.status !== 'ACTIVE' ? 'closed' : !cell.sku ? 'none' : cell.sku.status === 'ACTIVE' ? 'on' : 'off',
      sku: cell.sku,
    })),
  )
}

/** Shift+Space on a row: every SKU of the row ON when any is off, else every one off. */
export function rowToggle(cells: readonly MatrixCellState[]): Array<{ skuId: string; version: number; status: 'ACTIVE' | 'ARCHIVED' }> {
  const withSku = cells.filter((cell) => cell.sku && cell.state !== 'closed')
  const anyOff = withSku.some((cell) => cell.state === 'off')
  const status = anyOff ? 'ACTIVE' : 'ARCHIVED'
  return withSku.filter((cell) => (status === 'ACTIVE' ? cell.state === 'off' : cell.state === 'on')).map((cell) => ({ skuId: cell.sku!.id, version: cell.sku!.version, status }))
}

/** The cell an arrow key moves to, held at the edges. */
export function moveCell(at: { row: number; col: number }, key: string, rows: number, cols: number): { row: number; col: number } {
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max - 1, value))
  if (key === 'ArrowUp') return { row: clamp(at.row - 1, rows), col: at.col }
  if (key === 'ArrowDown') return { row: clamp(at.row + 1, rows), col: at.col }
  if (key === 'ArrowLeft') return { row: at.row, col: clamp(at.col - 1, cols) }
  if (key === 'ArrowRight') return { row: at.row, col: clamp(at.col + 1, cols) }
  if (key === 'Home') return { row: at.row, col: 0 }
  if (key === 'End') return { row: at.row, col: cols - 1 }
  return at
}

// ---- decimals as people type them -------------------------------------------------------------------------------------

/** "1,8" or "1.8" → "1.8"; "" → null (cleared); anything else → undefined (not a number). At most `scale` decimals. */
export function decimalInput(text: string, scale = 4): string | null | undefined {
  const trimmed = text.trim().replace(/\s/g, '')
  if (trimmed === '') return null
  const normal = trimmed.replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(normal)) return undefined
  const [whole, fraction = ''] = normal.split('.')
  if (fraction.length > scale) return undefined
  const cleanWhole = whole!.replace(/^0+(?=\d)/, '')
  const cleanFraction = fraction.replace(/0+$/, '')
  return cleanFraction ? `${cleanWhole}.${cleanFraction}` : cleanWhole
}

/** A decimal string as the person reads it ("1.8" → "1,8" in Italian), trailing zeros dropped. */
export function decimalText(value: string | null | undefined, locale: 'it' | 'en', maxDecimals = 4): string {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return value
  return new Intl.NumberFormat(locale === 'it' ? 'it-IT' : 'en-GB', { maximumFractionDigits: maxDecimals }).format(number)
}

/** A decimal from the API as a person types it back ("6.3500" → "6,35" in Italian, "6.35" in English), no grouping. */
export function editText(value: string | null | undefined, locale: 'it' | 'en'): string {
  if (value === null || value === undefined) return ''
  const normal = decimalInput(value, 12)
  if (normal === undefined || normal === null) return value
  return locale === 'it' ? normal.replace('.', ',') : normal
}

/** A cost figure (decimal string from the API, rounded once there) in its currency, two decimals for the eye. */
export function moneyText(value: string | null | undefined, currency: string, locale: 'it' | 'en', decimals = 2): string {
  if (value === null || value === undefined) return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  // A price below one unit keeps its own precision (thread at €0.012 a metre, never "€0.01").
  const max = Math.abs(number) < 1 && number !== 0 ? Math.max(decimals, 4) : decimals
  return formatMoney(number, currency, locale, { maximumFractionDigits: max }) // owr-b-10: the design's eur() — cents only when there are some
}

/** Minutes: "96,5 min". */
export const minutesText = (value: string | null | undefined, locale: 'it' | 'en'): string => decimalText(value, locale, 3)

// ---- the release check in words --------------------------------------------------------------------------------------

type BomIssue = BomView['issues'][number]

export interface Words {
  key: string
  params?: Record<string, string | number>
}

/** A BOM or routing finding in this app's words (the API's message is English and for logs), with where it is. */
export function issueWords(issue: BomIssue, bom: Pick<BomView, 'lines' | 'colourways'> | null, routing: Pick<RoutingView, 'steps'> | null): Words {
  const line = issue.lineId ? bom?.lines.find((entry) => entry.id === issue.lineId) : undefined
  const step = issue.stepId ? routing?.steps.find((entry) => entry.id === issue.stepId) : undefined
  const colourway = issue.colourwayId ? bom?.colourways.find((entry) => entry.id === issue.colourwayId) : undefined
  // A colour finding without a colourway is about the line's one colour ("it comes in colours: choose one").
  const lineOnly = (issue.code === 'COLOUR_MISSING' || issue.code === 'COLOUR_ARCHIVED') && !issue.colourwayId
  return {
    key: `issue.${issue.code}${lineOnly ? '_LINE' : ''}`,
    params: {
      line: line ? `${line.seq} · ${line.item.code}` : '—',
      size: issue.size ?? '—',
      colourway: colourway ? colourway.code : '—',
      step: step ? `${step.seq} · ${step.code}` : '—',
    },
  }
}

/** Which tab fixes an issue (routing codes on the routing; the rest on the BOM, the range and colourways on Overview & variants). */
export function issueTab(issue: Pick<BomIssue, 'code'>): StyleTab {
  if (isRoutingIssue(issue.code)) return 'routing'
  if (isVariantsIssue(issue.code)) return 'overview' // B-TH-261: Colourways & sizes is part of Overview & variants
  return 'bom'
}

// ---- B-TH-261: a range or colourway problem's Fix goes to the range and colourways on Overview & variants (`#style-variants`).
const isVariantsIssue = (code: string): boolean => ['NO_SIZE_RANGE', 'NO_ACTIVE_COLOURWAY'].includes(code)
export const issueHash = (issue: Pick<BomIssue, 'code'>): string => (isVariantsIssue(issue.code) ? `#${VARIANTS_ANCHOR}` : '')
// ---- end B-TH-261

/** A finding of the routing (blocker or warning), not of the BOM: the domain's one list. */
export const isRoutingIssue = (code: string): boolean => (ROUTING_ISSUE_CODES as readonly string[]).includes(code)

/** A routing blocker: it stops the release and puts a problem dot on the Operations tab. */
export const isRoutingBlocker = (code: string): boolean => (ROUTING_BLOCKERS as readonly string[]).includes(code)

/** B-W2b-88: a step as the BOM and the routing name it: "40 · CUC-MAN". */
export const stepLabel = (step: { readonly seq: number; readonly code: string }): string => `${step.seq} · ${step.code}`

/**
 * B-W2b-88: the choices of a step's parallel group: none (in sequence), every group the routing uses, and the next number
 * as a new group; the places of each group's steps, for the option's words (short: the cell is narrow; the line under it
 * names the steps).
 */
export function parallelChoices(steps: readonly Pick<RoutingStep, 'id' | 'seq' | 'code' | 'parallelGroup'>[]): { readonly groups: readonly { readonly group: number; readonly steps: readonly string[] }[]; readonly next: number } {
  const used = [...new Set(steps.flatMap((step) => (step.parallelGroup === null ? [] : [step.parallelGroup])))].sort((a, b) => a - b)
  return {
    groups: used.map((group) => ({ group, steps: steps.filter((step) => step.parallelGroup === group).map((step) => String(step.seq)) })),
    next: nextGroup(steps),
  }
}

/** B-W2b-88: the other steps of a step's parallel group, as labels (none: it runs in sequence). */
export const sideBySideWith = (step: Pick<RoutingStep, 'id' | 'parallelGroup'>, steps: readonly Pick<RoutingStep, 'id' | 'seq' | 'code' | 'parallelGroup'>[]): string[] =>
  step.parallelGroup === null ? [] : steps.filter((other) => other.id !== step.id && other.parallelGroup === step.parallelGroup).map(stepLabel)

/** Why "Release revision N" is held (a message key and params), or null when it would pass. */
export function releaseHeld(style: Pick<StyleView, 'status'>, revision: Pick<Revision, 'status'> | null, bom: BomView | null, can: StyleAbilities): Words | null {
  if (!revision) return { key: 'held.noRevision' }
  if (!can.release) return { key: 'held.noRelease' }
  if (style.status === 'ARCHIVED') return { key: 'held.archived' }
  if (revision.status !== 'DRAFT') return { key: 'held.notDraft' }
  if (!bom) return { key: 'held.checking' }
  if (bom.issues.length > 0) return { key: 'held.blockers', params: { count: bom.issues.length } }
  return null
}

/** The compliance checks that would stop production, labels or shipping after the release (said, not refused). */
export function complianceAfterRelease(compliance: StyleComplianceView | null): StyleComplianceView['checks'] {
  return compliance ? compliance.checks.filter((check) => check.state === 'BLOCKED' && check.code !== 'REVISION') : []
}

// ---- cost -----------------------------------------------------------------------------------------------------------

/** The cell the Cost tab opens on: the base size of the first colourway (else the first cell). */
export function defaultCostCell(sheet: Pick<CostSheetView, 'cells' | 'colourways' | 'sizes' | 'style'>): { colourwayId: string; size: string } | null {
  const colourwayId = sheet.colourways[0]?.id
  if (!colourwayId) return null
  const size = sheet.style.baseSize && sheet.sizes.includes(sheet.style.baseSize) ? sheet.style.baseSize : sheet.sizes[0]
  return size ? { colourwayId, size } : null
}

export function costCellOf(sheet: Pick<CostSheetView, 'cells'>, at: { colourwayId: string; size: string } | null): CostCell | null {
  if (!at) return null
  return sheet.cells.find((cell) => cell.colourwayId === at.colourwayId && cell.size === at.size) ?? null
}

/** A missing input in this app's words: what is missing and where, never a figure. */
export function missingWords(missing: MissingInput, sheet: Pick<CostSheetView, 'inputs'> | null, bom: Pick<BomView, 'lines'> | null): Words {
  const item = missing.itemId ? sheet?.inputs.materials.find((material) => material.itemId === missing.itemId) : undefined
  const line = missing.lineId ? bom?.lines.find((entry) => entry.id === missing.lineId) : undefined
  return {
    key: `missing.${missing.code}`,
    params: {
      material: item ? item.code : line ? line.item.code : '—',
      line: line ? `${line.seq} · ${line.item.code}` : '—',
      size: missing.size ?? '—',
      kind: missing.workCentreKind ?? '—',
    },
  }
}

/** The change of a cell's cost against the released revision, when both are known (else null). */
export function costChange(diff: { cells: ReadonlyArray<{ colourwayId: string; size: string; totalChange?: string | null }> } | null, at: { colourwayId: string; size: string } | null): string | null {
  if (!diff || !at) return null
  const cell = diff.cells.find((entry) => entry.colourwayId === at.colourwayId && entry.size === at.size)
  // A cell left out of the comparison did not change.
  if (!cell) return '0'
  return cell.totalChange ?? null
}

/** A share of a whole for a bar (0 … 100), never NaN. */
export function share(part: string | null | undefined, whole: string | null | undefined): number {
  const p = Number(part)
  const w = Number(whole)
  if (!Number.isFinite(p) || !Number.isFinite(w) || w <= 0) return 0
  return Math.max(0, Math.min(100, (p / w) * 100))
}

// ---- compliance -------------------------------------------------------------------------------------------------------

export const CELL_TONE: Record<StyleComplianceView['coverage']['cells'][number]['status'], Tone> = {
  COVERED: 'success',
  NOT_COVERED: 'danger',
  EXPIRED: 'danger',
  SUSPENDED: 'warning',
  NOT_REQUIRED: 'neutral',
}

export const CHECK_TONE: Record<StyleComplianceView['checks'][number]['state'], Tone> = { OK: 'success', BLOCKED: 'danger', NOT_REQUIRED: 'neutral' }

/** A SHA-256 of a file the browser read, for the store's check. */
export async function sha256Of(file: Blob): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** A file the DoC / leaflet upload takes: a PDF of at most 20 MB. */
export function documentFileProblem(file: { name: string; type: string; size: number }): string | null {
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return 'compliance.upload.notPdf'
  if (file.size > 20 * 1024 * 1024) return 'compliance.upload.tooBig'
  if (file.size === 0) return 'compliance.upload.empty'
  return null
}

/** Today in Europe/Rome as YYYY-MM-DD (a business date). */
export function romeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: SERVER_DAY_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}
