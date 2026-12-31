'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PROTECTION_GOES } from '@nexus/factory-domain/product/styles/protection'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { EDIT_RULE_OVERRIDABLE as EDIT_RULE_CODES } from '@nexus/factory-domain/product/lifecycle/rules'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useToast } from '@nexus/ui/components'
import { useUndo } from '../../../../lib/undo/use-undo'
import { isApiError } from '../../../../lib/api/errors'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { pictureReader } from '../../../../lib/record-picture/api' // owr-s5-f5a (rows 7 + 9)
import { AddPaperWindow } from '../../../../record-panels/add-paper/AddPaperWindow'
import { wentOutWords } from '../../../../record-panels/add-paper/model'
import { useLiveChanges } from '../../../../record-panels/live'
import { RecordCustomFields } from '../../../../record-panels/custom-fields/RecordCustomFields' // B-TH-280
// ---- B-TH-261: the style's thread docked beside every tab (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { putToStore, storeUrl } from '../../../../record-panels/store'
import { createTask, listAssignees, taskMakeProblem, taskReadProblem } from '../../../../record-panels/tasks/api'
import { checklistLines, type Assignable } from '../../../../record-panels/tasks/model'
import type { PanelRead } from '../../../../record-panels/model'
import {
  addBomLine,
  addColourway,
  announceDocument,
  archiveStyle,
  assignLabel,
  compareCost,
  confirmDocument,
  copyRevision,
  documentDownload,
  takeBackDocument,
  exportBom,
  finderOf,
  findToAdd,
  type FoundMaterial,
  getLeathers,
  productSheetPdf,
  putLeathers,
  generateSkus,
  getBom,
  markCeChecked, // owr-s5-f5 (row 8)
  getCompliance,
  getTypeChanges,
  getCostSheet,
  getMaterial,
  getRouting,
  getStyle,
  listStyleOrders,
  productRowOf,
  styleSource,
  listBrands,
  listColours,
  listLabelTemplates,
  listScales,
  listWorkshops,
  obsoleteRevision,
  reactivateStyle,
  releaseRevision,
  removeBomLine,
  setBomColours,
  setBomSizes,
  setGarmentTracking,
  startRevision,
  updateBomLine,
  updateColourway,
  updateRevision,
  updateSku,
  updateStep,
  updateStyle,
  type BomExportFormat,
  type BomView,
  type CostDiffView,
  type CostSheetView,
  type LeathersView,
  type MaterialView,
  type ProductRow,
  type RouteSummaryStep,
  type RoutingView,
  type StyleComplianceView,
  type StyleOrders,
  type StyleTypeChanges,
  type StyleView,
} from '../api'
import { setLeadTime, setStandardCost } from '../../materials/api' // owr-s4-6 (C6)
import type { LeatherFacts } from '@nexus/factory-domain/product/materials/contracts'
import { makeThing, readLeatherFacts } from '../../materials/quick/make'
import { useDuplicate } from '../duplicate/use-duplicate'
import { EVERY_COMPANY, useSheetImport } from '../import/sheet-import'
import { AgainButton } from '../made/AgainButton'
import { MadeTab } from '../made/MadeTab'
import { abilitiesOf, grainsOf, mayEditDraftParts, mayEditFacts, releasedOf, revisionInView, sha256Of, placeOfTab, tabOf, type StyleTab } from '../model'
// ---- owb-pd4 (steps 4.2–4.4): the Product sheet (a PDF, owr-s4-6), How it is made, Where it is used, the agreed prices ----
import { routeSummaryOf, sheetFileName } from './product-model'
// ---- end owb-pd4
import { readOnceMore, readProblem, writeProblem } from '../problems'
import type { BomViewMode, Loaded, Part, SaveState, StyleDialog, StyleNotice, StyleRecordViewModel } from './record-model'
import { StyleRecordView } from './view/StyleRecordView'
import { usePieces } from './pieces/use-pieces'
// B-W2b-238: Compliance › Material checks — blocked or unapproved materials of the revision in view.
import { useStyleApprovals } from '../../materials/approval/use-style-approvals'
import { useStyleComposition } from '../compliance/composition'
import { usePrepacks } from './prepacks/use-prepacks'
import { useProtectors } from './protectors/use-protectors'
// B-W2b-235: the Operations tab's routing in depth.
import { useRoutingDepth } from '../routing/depth/use-routing-depth'
// B-W2b-241: the Materials (BOM) tab in depth.
import { useBomDepth } from '../bom/depth/use-bom-depth'
// B-W2b-240: Sizes & measurements › Measurement spec.
import { useSpec } from './spec/use-spec'
// B-W2b-243: the Tech pack tab (its own container, mounted while the tab is open).
import { TechPackTab } from '../techpack/TechPackTab'
// B-W2b-236: Overview › Sketches and pictures; Files & patterns › Pattern files.
import { useGallery } from './gallery/use-gallery'
import { usePatternFiles } from './files-w2b/use-pattern-files'
// B-W2b-237: the depth (lifecycle, type, names per language, private label, completeness, where-used, GTINs).
import { useStyleDepth } from './overview/use-style-depth'
// B-W2b-430: the Cost tab's cost sheets (a container of its own, mounted while the tab is open).
import { CostSheets } from '../cost/versions/CostSheets'
import { depthSlots } from './overview/slots'
import { NEW_NS } from '../new/model'
import { useStillOpen } from '../new/use-still-open'
import { useProductPrice } from '../../../sales/pricelists/first/use-first-price'
import { ProtectionAct, ProtectionAgain } from '../../../../record-panels/protection/Protection'
import { alsoCalled } from '@nexus/factory-domain/product/styles/protects-by-name'
import { askedOf } from '../list/list-model'
// B-W2b-283 (FU1:01): the markets the style is sold in, on the Overview.
import { useStyleMarkets } from './overview/markets/use-style-markets'
import { MarketsCard } from './overview/markets/view/MarketsCard'
// B-W2b-245: Versions & changes (the tab, Compare revisions) and the Release modal on B-W2b-231's gate.
import { useVersions } from '../versions/use-versions'
import { versionsCan } from '../versions/model'
// owr-s4-8 (G4): Versions & changes › Changes asked — read on every tab (the tab's count), ask for a change, mark as done.
import { useAsks } from '../versions/use-asks'
import { asksCan } from '../versions/asks-model'
// owr-s4-14b item 14: Versions & changes › What changed — the product history, read while the tab shows.
import { useHistory } from '../versions/use-history'
import { useReleaseGate } from '../release/use-release'
import { releaseAskOf } from '../release/model' // owr-s2-release-too: "Release for these too…" asks Release more by the address
import { factoryNameOf } from '../maker'
import { readGate, type GateView } from '../release/api' // owr-s4-14b (look C4)

/**
 * `/w/<company>/products/styles/<id>?tab=overview|sizes|bom|routing|cost|techpack|compliance|patterns|versions&rev=` (SCR-041 …
 * SCR-045): loads the style (product.styles.view; the API checks the company) and, for the revision in view, the parts the person's
 * role reads — the BOM (its release check), the routing, the compliance tab — each failing alone; it does what the view asks, one
 * write at a time, each with the version as read (a 409 reads it again and says so, never overwrites). Live: the style's events
 * read it again; with unsaved work the page says it changed instead. B-TH-261: an old `?tab=variants|files|activity` lands on
 * its tab (activity: the overview with the thread open); the style's thread is docked beside every tab.
 */
export function StyleRecord({ styleId }: { styleId: string }) {
  return (
    <WithMessages namespaces={['products', 'records', NEW_NS]}>
      <StyleRecordContainer styleId={styleId} />
    </WithMessages>
  )
}

function StyleRecordContainer({ styleId }: { styleId: string }) {
  const api = useOfficeApi()
  // owr-s5-f5a (PRODUCTS rows 7 + 9; prod.js:80 = mat.js:60 `orderPic`): the orders' own pictures in the order rows (lib/record-picture).
  const orderPictures = useMemo(() => pictureReader(api), [api])
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const askedRevision = params?.get('rev') ?? null
  const prefix = pathname.replace(/\/products\/styles\/[^/]+\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const tab = placeOfTab(tabOf(params?.get('tab')), can)
  const grains = useMemo(() => grainsOf(session.permissions), [session.permissions])
  const companyId = session.company?.id ?? null
  const locale = useLocale()
  const t = useT('products')

  const [style, setStyle] = useState<Loaded<StyleView>>({ status: 'loading' })
  // owb-pd4 (step 4.3): How it is made — the route summary every style answer carries (pd1), taken from the product's read.
  const [routeSummary, setRouteSummary] = useState<RouteSummaryStep[] | null>(null)
  // owb-pd4 (steps 4.3, 4.4): the open order lines of the product; the product's own list row (its agreed price range).
  const [orders, setOrders] = useState<Part<StyleOrders>>({ status: 'idle' })
  const [agreed, setAgreed] = useState<Part<ProductRow | null>>({ status: 'idle' })
  // owr-s4-6 (C9; prototype mat.js:49 "Main material"): the product's leathers and the library's choices, read once the Materials tab shows.
  const [leathers, setLeathers] = useState<Part<LeathersView>>({ status: 'idle' })
  const styleRef = useRef<StyleView | null>(null)
  const [bom, setBom] = useState<Part<BomView>>({ status: 'idle' })
  const bomRef = useRef<BomView | null>(null)
  const [routing, setRouting] = useState<Part<RoutingView>>({ status: 'idle' })
  const routingRef = useRef<RoutingView | null>(null)
  const [compliance, setCompliance] = useState<Part<StyleComplianceView>>({ status: 'idle' })
  /** The shipments that left with a paper taken back here, in words. */
  const [wentOut, setWentOut] = useState<string | null>(null)
  const [addingPapers, setAddingPapers] = useState(false)
  const leftWith = (went: Parameters<typeof wentOutWords>[0], how: 'said' | 'saidBefore' = 'said'): string | null => {
    const shipments = wentOutWords(went, (key, params) => t(`compliance.docs.${key}`, params))
    return shipments === null ? null : t(`compliance.docs.wentOut.${how}`, { shipments })
  }
  const [typeChanges, setTypeChanges] = useState<Part<StyleTypeChanges>>({ status: 'idle' })
  const [taskPeople, setTaskPeople] = useState<PanelRead<readonly Assignable[]> | null>(null)
  const [cost, setCost] = useState<Part<CostSheetView>>({ status: 'idle' })
  const [costCompare, setCostCompare] = useState<CostDiffView | null>(null)
  const [costCell, setCostCell] = useState<{ colourwayId: string; size: string } | null>(null)
  const [materials, setMaterials] = useState<Record<string, MaterialView | null>>({})
  const [picked, setPicked] = useState<NonNullable<StyleRecordViewModel['picked']>>({})
  const [materialSearch, setMaterialSearch] = useState<StyleRecordViewModel['materialSearch']>({ query: '', results: null, problem: null })
  const [leatherFacts, setLeatherFacts] = useState<LeatherFacts | null>(null)
  /** The latest version of the revision in view (a revision's BOM and routing are one versioned record). */
  const revisionVersionRef = useRef<{ id: string; version: number } | null>(null)
  const [libraries, setLibraries] = useState<StyleRecordViewModel['libraries']>({ scales: null, colours: null, brands: null, labels: null, workshops: null })
  const [refused, setRefused] = useState<string[]>([])
  const [exporting, setExporting] = useState<BomExportFormat | null>(null)
  const [save, setSave] = useState<SaveState>({ state: 'idle', at: null })
  const [dialog, setDialog] = useState<StyleDialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<StyleNotice | null>(null)
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const [bomView, setBomView] = useState<BomViewMode>('lines')
  const inFlight = useRef(0)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const value = style.status === 'ready' ? style.value : null
  const revision = value ? revisionInView(value.revisions, askedRevision) : null
  const revisionId = revision?.id ?? null

  const setStyleValue = useCallback((next: StyleView) => {
    styleRef.current = next
    setStyle({ status: 'ready', value: next })
  }, [])
  const setBomValue = useCallback((next: BomView) => {
    bomRef.current = next
    revisionVersionRef.current = { id: next.revision.id, version: next.revision.version }
    setBom({ status: 'ready', value: next })
  }, [])
  const setRoutingValue = useCallback((next: RoutingView) => {
    routingRef.current = next
    revisionVersionRef.current = { id: next.revision.id, version: next.revision.version }
    setRouting({ status: 'ready', value: next })
  }, [])

  const loadStyle = useCallback(async () => {
    try {
      const next = await getStyle(api, styleId)
      setStyleValue(next)
      setRouteSummary(routeSummaryOf(next))
      setChanged(null)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setStyle({ status: 'not_found' })
      else if (isApiError(error) && error.kind === 'forbidden') setStyle({ status: 'forbidden' })
      else setStyle({ status: 'error', problem: readProblem(error) })
    }
  }, [api, styleId, setStyleValue])

  /**
   * owr-f1-b (owr-s4-20b open): the revision whose parts the page reads now — a part read refused with 429 is asked once more after
   * ~2 s (problems readOnceMore), only while the same revision is still in view.
   */
  const partsOf = useRef<string | null>(null)
  const stillFor = (id: string | null) => () => partsOf.current === id

  /** The cost sheet of a revision, and (for a draft of a style with a released revision) the change against it. */
  const loadCost = (id: string) => {
    const style = styleRef.current
    // A tenant-wide style is priced for the company the page works in; a company's style for its own company.
    const pricedFor = style && style.companyId === null ? companyId : null
    setCost((current) => (current.status === 'ready' && current.value.revision.id === id ? current : { status: 'loading' }))
    readOnceMore(() => getCostSheet(api, styleId, id, pricedFor), stillFor(id))
      .then((sheet) => setCost({ status: 'ready', value: sheet }))
      .catch((error: unknown) => setCost({ status: 'error', problem: readProblem(error) }))
    const released = style ? releasedOf(style.revisions) : null
    const viewing = style?.revisions.find((entry) => entry.id === id)
    if (released && viewing && viewing.status === 'DRAFT') {
      readOnceMore(() => compareCost(api, styleId, released.id, id, pricedFor), stillFor(id))
        .then(setCostCompare)
        .catch(() => setCostCompare(null))
    } else setCostCompare(null)
  }

  const loadParts = useCallback(
    (id: string | null) => {
      partsOf.current = id
      if (!id) {
        bomRef.current = null
        setBom({ status: 'idle' })
        setRouting({ status: 'idle' })
      } else {
        if (can.bomView) {
          setBom((current) => (current.status === 'ready' && current.value.revision.id === id ? current : { status: 'loading' }))
          readOnceMore(() => getBom(api, styleId, id), stillFor(id))
            .then(setBomValue)
            .catch((error: unknown) => setBom({ status: 'error', problem: readProblem(error) }))
        }
        if (can.routingView) {
          setRouting((current) => (current.status === 'ready' && current.value.revision.id === id ? current : { status: 'loading' }))
          readOnceMore(() => getRouting(api, styleId, id), stillFor(id))
            .then(setRoutingValue)
            .catch((error: unknown) => setRouting({ status: 'error', problem: readProblem(error) }))
        }
        if (can.costView) loadCost(id)
      }
      // owb-b-f1d: the tab's own read takes compliance.certificates.view OR product.compliance.view (Sales).
      if (can.complianceTab)
        readOnceMore(() => getCompliance(api, styleId, id), stillFor(id))
          .then((next) => setCompliance({ status: 'ready', value: next }))
          .catch((error: unknown) => setCompliance({ status: 'error', problem: readProblem(error) }))
      if (can.complianceView) {
        // W2a (B-W2a-66): what the revision changes against the certified type (Changes that may need the notified body) — a
        // Compliance AREA read (/compliance/type-changes), compliance.certificates.view only.
        readOnceMore(() => getTypeChanges(api, styleId, id), stillFor(id))
          .then((next) => setTypeChanges({ status: 'ready', value: next }))
          .catch((error: unknown) => setTypeChanges({ status: 'error', problem: readProblem(error) }))
      }
    },
    [api, styleId, can.bomView, can.routingView, can.complianceView, can.complianceTab, can.costView, setBomValue, setRoutingValue],
  )

  useEffect(() => {
    void loadStyle()
  }, [loadStyle])

  // The parts of the revision in view, read again when another revision is chosen.
  const versionKey = value ? `${revisionId}:${value.revisions.map((entry) => `${entry.id}.${entry.status}`).join(',')}` : null
  useEffect(() => {
    if (versionKey !== null) loadParts(revisionId)
    // The key holds the revision in view and every revision's state.
  }, [versionKey])

  // The libraries the forms pick from (each optional: without it the field is drawn as text).
  useEffect(() => {
    listScales(api, companyId)
      .then((scales) => setLibraries((current) => ({ ...current, scales })))
      .catch(() => undefined)
    listColours(api, companyId)
      .then((colours) => setLibraries((current) => ({ ...current, colours })))
      .catch(() => undefined)
    if (can.brands)
      listBrands(api)
        .then((brands) => setLibraries((current) => ({ ...current, brands })))
        .catch(() => undefined)
    if (can.labels && can.complianceView)
      listLabelTemplates(api)
        .then((labels) => setLibraries((current) => ({ ...current, labels })))
        .catch(() => setLibraries((current) => ({ ...current, labels: [] })))
  }, [api, companyId, can.brands, can.labels, can.complianceView])

  // ---- B-TH-261: "Made from INQ-…" — the request this style draft was made from, read once per style with sales.inquiries.view
  // (the route asks it; the style is read as its own read, so another brand's style is never answered). Null: none, or not read.
  const readsRequests = session.permissions.includes('sales.inquiries.view')
  const [madeFrom, setMadeFrom] = useState<{ inquiryId: string; number: string } | null>(null)
  useEffect(() => {
    setMadeFrom(null)
    if (!readsRequests) return
    const controller = new AbortController()
    styleSource(api, styleId, controller.signal)
      .then(setMadeFrom)
      .catch(() => setMadeFrom(null))
    return () => controller.abort()
  }, [api, styleId, readsRequests])
  // ---- end B-TH-261

  const hrefFor = (next: StyleTab, rev: string | null = askedRevision) => `${prefix}/products/styles/${styleId}?tab=${next}${rev ? `&rev=${rev}` : ''}`

  // ---- live -----------------------------------------------------------------------------------------------------------
  const piecesReload = useRef<() => void>(() => undefined)
  // B-W2b-233: the Sizes & measurements tab's sections.
  const sizesReload = useRef<() => void>(() => undefined)
  // B-W2b-235: the routing in depth.
  const routingDepthReload = useRef<() => void>(() => undefined)
  // B-W2b-241: the BOM in depth.
  const bomDepthReload = useRef<() => void>(() => undefined)
  // B-W2b-240: the Measurement spec.
  const specReload = useRef<() => void>(() => undefined)
  // B-W2b-245: the Versions & changes tab.
  const versionsReload = useRef<() => void>(() => undefined)
  // owr-s4-8: Changes asked.
  const asksReload = useRef<() => void>(() => undefined)
  const reloadAll = useCallback(() => {
    void loadStyle()
    loadParts(revisionId)
    piecesReload.current()
    sizesReload.current()
    routingDepthReload.current()
    bomDepthReload.current() // B-W2b-241
    // B-W2b-240
    specReload.current()
    // B-W2b-245
    versionsReload.current()
    // owr-s4-8
    asksReload.current()
  }, [loadStyle, loadParts, revisionId])

  // W2a: Duplicate style (the band's ⋯) and Import BOM (importer product.bom; the rows name their styles).
  const duplicate = useDuplicate(api)
  const companies = useMemo(() => session.companies.map((company) => ({ id: company.id, name: company.name })), [session.companies])
  const importRights = useMemo(() => ({ view: session.permissions.includes('imports.view'), run: can.imports, apply: can.importsApply, people: false }), [session.permissions, can.imports, can.importsApply])
  const bomImport = useSheetImport(api, {
    importerKey: 'product.bom',
    // The job's company is the style's: a style of every company is imported by a job for every company.
    companyId: value ? (value.companyId ?? EVERY_COMPANY) : (companyId ?? ''),
    companies,
    everyCompany: t('newStyle.everyCompany'),
    rights: importRights,
    locale,
    onApplied: () => reloadAll(),
  })

  // B-W2b-238: the approvals of the revision's materials, read while Compliance shows (again when one is decided).
  const approvals = useStyleApprovals({ api, styleId, revisionId, enabled: tab === 'compliance' && can.bomView })
  const reloadApprovals = useRef(approvals.reload)
  reloadApprovals.current = approvals.reload
  // B-W2b-270: the composition computed from the BOM, read while Compliance shows (compliance.certificates.view).
  const composition = useStyleComposition({ api, styleId, revisionId, enabled: tab === 'compliance' && can.complianceView })

  useLiveChanges({
    onChange: (change) => {
      if (change.type === 'material.approval_changed') reloadApprovals.current()
      if (change.fields.styleId !== styleId) return
      if (inFlight.current > 0) return
      if (dialog) void (change.own || setChanged({ at: new Date().toISOString() }))
      else reloadAll()
    },
    onReconnect: () => {
      if (inFlight.current === 0 && !dialog) reloadAll()
    },
  })

  // ---- writes ---------------------------------------------------------------------------------------------------------
  const enqueue = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(work, work)
    queue.current = next.catch(() => undefined)
    return next
  }, [])

  // owr-s4-eb (the override kit; F10 W4 + BLOCKS.md E12): a write the server holds only with stops that may be passed — the frozen sizes
  // (anyone who may change the style) or the edit rule (product.styles.editRule.override) — opens the ONE "Do it anyway…" window; its
  // button sends the same write again with `override`. Another stop, or one this person may not pass, is the refusal as before.
  const [anyway, setAnyway] = useState<{ warnings: OverrideWarning[]; words: string; send: (override: OverrideInput) => void } | null>(null)
  const passable = (warnings: readonly OverrideWarning[]): boolean => warnings.every((warning) => warning.code === 'SIZES_FROZEN' || warning.code === 'SIZE_ADDED' || warning.code === PROTECTION_GOES || (EDIT_RULE_CODES.has(warning.code) && can.editRuleOverride === true))

  /** One write; true when the server took it. A 409 reads the style again and says why. `anyway`: the act's words, sent again with a reason. */
  const run = useCallback(
    async (work: (override?: OverrideInput) => Promise<void>, done?: StyleNotice, anywayWords?: string): Promise<boolean> =>
      enqueue(async () => {
        inFlight.current++
        setBusy(true)
        setSave({ state: 'saving', at: null })
        try {
          await work()
          setSave({ state: 'saved', at: new Date().toISOString() })
          setNotice(done ?? null)
          setRefused([])
          return true
        } catch (error) {
          const warnings = anywayWords ? overrideWarningsOf(error) : null
          if (warnings && passable(warnings)) {
            setSave((state) => ({ state: 'idle', at: state.at }))
            setAnyway({ warnings, words: anywayWords!, send: (override) => void run(() => work(override), done) })
            return false
          }
          const problem = writeProblem(error)
          setNotice({ key: problem.key, tone: 'danger' })
          setRefused(problem.paths)
          setSave((state) => ({ state: 'failed', at: state.at }))
          if (problem.reload) reloadAll()
          return false
        } finally {
          inFlight.current--
          setBusy(false)
        }
      }),
    [enqueue, reloadAll, can],
  )

  const current = () => styleRef.current
  const revisionVersion = (id: string): { id: string; version: number } | null => {
    if (revisionVersionRef.current?.id === id) return revisionVersionRef.current
    const fromBom = bomRef.current?.revision.id === id ? bomRef.current.revision : null
    if (fromBom) return { id, version: fromBom.version }
    const listed = styleRef.current?.revisions.find((entry) => entry.id === id)
    return listed ? { id, version: listed.version } : null
  }

  const goToRevision = (id: string) => router.replace(hrefFor(tab, id))
  /** A version took over (saved, or an old one again): the page shows the one in use, never the address's old one. */
  const showInUse = () => {
    if (askedRevision) router.replace(hrefFor(tab, null))
    reloadAll()
  }

  // B-W2b-95: the Files & patterns tab's pattern pieces (read with the BOM's right; writes through the one queue above).
  const onPiecesVersion = useCallback((next: { id: string; version: number }) => {
    revisionVersionRef.current = next
  }, [])
  const pieces = usePieces({ api, styleId, revisionId, loadKey: versionKey, enabled: can.bomView, write: run, versionOf: revisionVersion, onVersion: onPiecesVersion })
  piecesReload.current = pieces.reload

  // B-W2b-233: the Sizes & measurements tab's prepacks (the style's read) and protector placement (the BOM's), read while the tab is open.
  const prepacks = usePrepacks({ api, styleId, loadKey: value ? `${value.id}:${value.version}` : null, enabled: tab === 'sizes' && can.view, canManage: session.permissions.includes('product.prepacks.manage'), write: run })
  // owb-pd5 (step 5.0; pd4s s.2): the protector placement reads with product.styles.view too (Sales reads the Sizes tab).
  const protectors = useProtectors({ api, styleId, revisionId, loadKey: versionKey, enabled: tab === 'sizes' && can.view, write: run })
  sizesReload.current = () => {
    prepacks.reload()
    protectors.reload()
  }
  // B-W2b-236: the pictures (the style's read; changes with product.styles.manage, uploads also files.upload) and the
  // revision's pattern files (the BOM's read; changes with product.bom.manage), each read while its tab is open.
  const pictureStyle = useMemo(() => (value ? { id: value.id, companyId: value.companyId } : null), [value?.id, value?.companyId])
  // owb-pd4 (step 4.2): read on every tab — the band's picture and the Overview's sheet preview; the designer changes them on a
  // draft too (S4 settle 6: the server checks the draft).
  const mayPictures = value ? mayEditFacts(value, can) : can.manage
  const gallery = useGallery({ api, style: pictureStyle, loadKey: value ? `${value.id}:${value.version}` : null, enabled: can.view, canManage: mayPictures && session.permissions.includes('files.upload'), canArrange: mayPictures, write: run })
  const patternFiles = usePatternFiles({ api, style: pictureStyle, revisionId, loadKey: versionKey, enabled: (tab === 'patterns' || tab === 'made') && can.bomView, canManage: can.bomManage && session.permissions.includes('files.upload'), canEdit: can.bomManage, write: run })

  // B-W2b-235: the Operations tab's routing in depth (read while the tab is open; writes through the one queue above, each
  // moving the revision's version; after one the routing and the cost are read again).
  const routingDepth = useRoutingDepth({
    api,
    styleId,
    revisionId,
    loadKey: versionKey,
    enabled: tab === 'routing' && can.routingView,
    canManage: can.routingManage,
    companyId: value?.companyId ?? companyId,
    readable: { plans: session.permissions.includes('quality.plans.view'), classes: session.permissions.includes('plant.view') },
    write: run,
    versionOf: revisionVersion,
    onVersion: onPiecesVersion,
    onChanged: () => afterBom(),
  })
  routingDepthReload.current = routingDepth.reload
  // B-W2b-240: the Sizes & measurements tab's Measurement spec (the BOM's read; written through the one queue above at the
  // spec's own version, so a BOM edit of the same draft never clashes with it).
  // owb-pd4 (S4 settle 6): the designer changes the size table and how to measure of a DRAFT (the spec's own rule holds a released one).
  const specCan = useMemo(() => ({ manage: mayEditDraftParts(can), release: session.permissions.includes('product.bom.release'), library: can.view }), [can, session.permissions])
  // owb-pd5 (step 5.0; pd4s s.2): the spec and its how-to words read with product.styles.view too.
  const spec = useSpec({ api, styleId, revisionId, scaleId: value?.sizeScale?.id ?? null, loadKey: versionKey, enabled: tab === 'sizes' && can.view, can: specCan, write: run })
  specReload.current = spec.reload

  // B-W2b-241: the BOM in depth — the structure and its check with the BOM's read (the tab's mark), the lines in depth and
  // the options while the tab is open; writes through the one queue above, each moving the revision's version; after one
  // W1's BOM and the cost are read again (a customer's line has no cost).
  const bomDepth = useBomDepth({
    api,
    styleId,
    revisionId,
    loadKey: versionKey,
    enabled: can.bomView,
    tabOpen: tab === 'bom',
    // owb-pd5 (step 5.1; S4 settle 6): the designer changes the BOM of a DRAFT too (the server checks the draft).
    canManage: mayEditDraftParts(can),
    companyId,
    write: run,
    versionOf: revisionVersion,
    onVersion: onPiecesVersion,
    onChanged: () => afterRouting(),
    sizes: (lineId, values) => bomWrite((target) => setBomSizes(api, styleId, target, lineId, values)),
  })
  bomDepthReload.current = bomDepth.reload

  // B-W2b-245: Versions & changes — read while the tab (or Compare revisions) shows, again when a revision moves. The Release
  // modal reads B-W2b-231's gate while it is open (the draft in view: release; the released revision: "Release more…") and
  // writes through the one queue above (the scope first when it changes, then W1's release).
  const [widenOpen, setWidenOpen] = useState(false)
  const versionsRights = useMemo(() => versionsCan(session.permissions), [session.permissions])
  const versions = useVersions({
    api,
    styleId,
    companyId,
    tenantWide: value ? value.companyId === null : false,
    me: session.user.id,
    can: versionsRights,
    enabled: tab === 'versions',
    loadKey: versionKey,
    onWiden: () => setWidenOpen(true),
  })
  versionsReload.current = versions.reload
  // owr-s4-8 (G4, walks 64 and 66): the style's asks — sales asks on the revisions-only view too; "Mark as done" is today's change right.
  const asksRights = useMemo(() => asksCan(session.permissions), [session.permissions])
  const asks = useAsks({
    api,
    style: value ? { id: value.id, companyId: value.companyId } : null,
    companyId,
    me: session.user.id,
    can: asksRights,
    loadKey: versionKey,
    onChanged: () => versions.reload(),
  })
  asksReload.current = asks.reload
  // owr-s4-14b item 14 (SP-22 / SP-23; prod.js:110): What changed — read while Versions & changes shows, again when a revision moves.
  const history = useHistory({ api, styleId: value?.id ?? null, enabled: tab === 'versions', loadKey: versionKey })
  const releasedNow = value ? releasedOf(value.revisions) : null
  // owr-s2-release-too (no-stops § 3 row 7; BLOCKS A23): a quote's "Release for these too…" opens "Release more" once, ticked —
  // only for who may release (product.bom.release) a revision that is released for some colourways or sizes; the press stays theirs.
  const releaseAsk = useMemo(() => releaseAskOf(params), [params])
  const releaseAsked = useRef(false)
  const [askedOpen, setAskedOpen] = useState(false) // the window the address opened (a later "Release more…" by hand opens plain)
  useEffect(() => {
    if (releaseAsked.current || !releaseAsk || !releasedNow || !can.release || !can.bomView) return
    releaseAsked.current = true
    setAskedOpen(true)
    setWidenOpen(true)
  }, [releaseAsk, releasedNow, can.release, can.bomView])
  const releaseOpen =
    dialog?.kind === 'release' && revision?.status === 'DRAFT' && can.bomView
      ? { revisionId: revision.id, mode: 'release' as const }
      : widenOpen && releasedNow && can.bomView
        ? { revisionId: releasedNow.id, mode: 'widen' as const }
        : null
  const releaseGate = useReleaseGate({
    api,
    styleId,
    open: releaseOpen,
    write: (work) =>
      run(
        work,
        releaseOpen?.mode === 'widen'
          ? { key: 'notice.widened', tone: 'success', params: { revision: releasedNow?.revision ?? 0 } }
          : { key: 'notice.released', tone: 'success', params: { revision: revision?.revision ?? 0 } },
      ),
    versionOf: revisionVersion,
    onReleased: async (next) => {
      setBomValue(next)
      await loadStyle()
      loadParts(revisionId)
    },
    onWidened: () => {
      void loadStyle()
      versions.reload()
    },
    onClose: () => {
      setWidenOpen(false)
      setAskedOpen(false)
      if (dialog?.kind === 'release') setDialog(null)
    },
    preset: askedOpen && releaseOpen?.mode === 'widen' ? releaseAsk : null,
  })

  /** After a BOM write: the routing (its version moved) and the cost read again; and the other way round. */
  const afterBom = () => {
    if (!revisionId) return
    // owr-s4-6 (C9): a BOM write may move the main line; the server's main-line hook moves the main leather with it — read them again.
    if (leathers.status === 'ready') getLeathers(api, styleId).then((value) => setLeathers({ status: 'ready', value })).catch(() => undefined)
    pieces.reload()
    protectors.reload()
    bomDepth.reload() // B-W2b-241
    if (can.routingView) getRouting(api, styleId, revisionId).then(setRoutingValue).catch(() => undefined)
    if (can.costView) loadCost(revisionId)
  }
  const afterRouting = () => {
    if (!revisionId) return
    if (can.bomView) getBom(api, styleId, revisionId).then(setBomValue).catch(() => undefined)
    if (can.costView) loadCost(revisionId)
  }
  const bomWrite = (work: (target: { id: string; version: number }) => Promise<BomView>, done?: StyleNotice) =>
    run(async () => {
      const target = revisionId ? revisionVersion(revisionId) : null
      if (!target) return
      setBomValue(await work(target))
      afterBom()
    }, done)
  const routingWrite = (work: (target: { id: string; version: number }) => Promise<RoutingView>, done?: StyleNotice) =>
    run(async () => {
      const target = revisionId ? revisionVersion(revisionId) : null
      if (!target) return
      setRoutingValue(await work(target))
      afterRouting()
    }, done)

  const keepPicked = (rows: readonly FoundMaterial[]) => setPicked((current) => ({ ...current, ...Object.fromEntries(rows.filter((row) => row.colours).map((row) => [row.id, row])) }))
  const loadMaterial = (itemId: string) => {
    // owr-s4-20c (look round 4 W80: Dina's Materials tab asked GET /product/materials/<id> and got 403): a material's own read is
    // product.materials.view (api product/materials manifest) — a role without it never asks (the parts that would show it say "—").
    if (!can.materials) {
      const code = bom.status === 'ready' ? bom.value.lines.find((line) => line.item.id === itemId)?.item.code : undefined
      if (finderOf(session.permissions) === 'pick' && code) findToAdd(api, session.permissions, code, { id: styleId, companyId }).then(keepPicked).catch(() => undefined)
      return
    }
    setMaterials((current) => (itemId in current ? current : { ...current, [itemId]: null }))
    getMaterial(api, itemId)
      .then((material) => setMaterials((current) => ({ ...current, [itemId]: material })))
      .catch(() => undefined)
  }
  const materialSeq = useRef(0)
  const onMaterialQuery = (query: string) => {
    const mine = ++materialSeq.current
    setMaterialSearch({ query, results: null, problem: null })
    findToAdd(api, session.permissions, query, { id: styleId, companyId })
      .then((results) => {
        keepPicked(results)
        if (mine === materialSeq.current) setMaterialSearch({ query, results, problem: null })
      })
      .catch((error: unknown) => mine === materialSeq.current && setMaterialSearch({ query, results: null, problem: readProblem(error) }))
  }

  const exportFile = (format: BomExportFormat) => {
    const style = styleRef.current
    const rev = style && revisionId ? style.revisions.find((entry) => entry.id === revisionId) : null
    if (!style || !rev || exporting) return
    setExporting(format)
    exportBom(api, style.id, rev.id, format, locale)
      .then((bytes) => {
        const type = format === 'pdf' ? 'application/pdf' : format === 'csv' ? 'text/csv;charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `${style.code}-r${rev.revision}-bom.${format}`
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      })
      .catch((error: unknown) => setNotice({ key: readProblem(error), tone: 'danger' }))
      .finally(() => setExporting(null))
  }

  // owr-s4-6 (C4; design prod.js:180): the Product sheet (PDF) — downloaded at once ("Downloaded: <name>"; "The sheet could not be made.").
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const downloadSheet = () => {
    const style = styleRef.current
    if (!style) return
    const name = sheetFileName(style.name)
    productSheetPdf(api, style.id, revisionId)
      .then((bytes) => {
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = name
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        toast(t('notice.sheetDownloaded', { name }), 'success')
      })
      .catch(() => toast(t('notice.sheetFailed'), 'danger'))
  }

  const loadWorkshops = () => {
    if (!can.workshops) return
    listWorkshops(api)
      .then((workshops) => setLibraries((current) => ({ ...current, workshops })))
      .catch(() => setLibraries((current) => ({ ...current, workshops: [] })))
  }

  // ---- owb-pd4 (steps 4.3, 4.4): the open order lines (orders.view, or the designer's own: orders.view.own) while Overview or Sizes
  // shows; the product's own list row (its agreed price range) while Overview shows, with the price grain. Each fails alone.
  const readsOrders = session.permissions.includes('orders.view') || session.permissions.includes('orders.view.own')
  // owb-pd5 (step 5.1): the Materials tab's "Open orders need" reads the same open lines.
  const ordersWanted = readsOrders && (tab === 'overview' || tab === 'sizes' || tab === 'bom')
  const [ordersTick, setOrdersTick] = useState(0)
  useEffect(() => {
    if (!ordersWanted) return
    const controller = new AbortController()
    setOrders((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    listStyleOrders(api, styleId, controller.signal)
      .then((next) => setOrders({ status: 'ready', value: next }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setOrders({ status: 'error', problem: readProblem(error) })
      })
    return () => controller.abort()
  }, [api, styleId, ordersWanted, ordersTick])
  // owb-pd5 (step 5.2): the released revision's BOM while a draft's Materials show — the CE re-check compares the two.
  const releasedForCheck = value ? releasedOf(value.revisions) : null
  const releasedCheckId = tab === 'bom' && can.bomView && revision?.status === 'DRAFT' && releasedForCheck ? releasedForCheck.id : null
  const [releasedBom, setReleasedBom] = useState<Part<BomView>>({ status: 'idle' })
  useEffect(() => {
    if (!releasedCheckId) {
      setReleasedBom({ status: 'idle' })
      return
    }
    let live = true
    setReleasedBom((current) => (current.status === 'ready' && current.value.revision.id === releasedCheckId ? current : { status: 'loading' }))
    getBom(api, styleId, releasedCheckId)
      .then((next) => live && setReleasedBom({ status: 'ready', value: next }))
      .catch((error: unknown) => live && setReleasedBom({ status: 'error', problem: readProblem(error) }))
    return () => {
      live = false
    }
  }, [api, styleId, releasedCheckId])
  const agreedWanted = grains.price && tab === 'overview' && value !== null
  const valueCode = value?.code ?? null
  useEffect(() => {
    if (!agreedWanted || !valueCode) return
    const controller = new AbortController()
    setAgreed((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    productRowOf(api, { id: styleId, code: valueCode }, controller.signal)
      .then((row) => setAgreed({ status: 'ready', value: row }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setAgreed({ status: 'error', problem: readProblem(error) })
      })
    return () => controller.abort()
  }, [api, styleId, agreedWanted, valueCode])
  // ---- end owb-pd4
  // owr-s4-14b (look C4 / SP-4; design prod.js:81 Product facts "Materials", :142 the sheet's "Material"): the Overview reads the product's
  // leathers too (GET …/leathers, product.styles.view — Sam reads it as well), so Product facts, the sheet preview and the PDF name the
  // same material (the leathers, the main one first; else the BOM's main line).
  const leathersWanted = (tab === 'overview' || (can.bomView && tab === 'bom')) && leathers.status === 'idle'
  useEffect(() => {
    if (!leathersWanted) return
    setLeathers({ status: 'loading' })
    getLeathers(api, styleId)
      .then((value) => setLeathers({ status: 'ready', value }))
      .catch((error: unknown) => setLeathers({ status: 'error', problem: readProblem(error) }))
  }, [api, styleId, leathersWanted])

  // owr-s4-14b (look C4; design prod.js:84 Before release: one warning row per thing): the newest draft's release gate in detail, read
  // while the Overview shows for a person who reads the BOM (the gate's own right, product.bom.view) — its blockers are the rows, the
  // same blockers the ONE count (list-model thingsBeforeRelease) counts on the gate summary; read again when the draft's BOM changes.
  const draftId = value?.revisions.find((entry) => entry.status === 'DRAFT')?.id ?? null
  // The count and its rows are read at the same moments: a change of the product's own facts (its sizes, its kind) too, not only of the draft.
  const gateKey = `${versionKey ?? ''}:${value?.version ?? ''}:${bom.status === 'ready' ? bom.value.revision.version : ''}:${routing.status === 'ready' ? routing.value.revision.version : ''}`
  const gateWanted = can.bomView && tab === 'overview' && draftId !== null
  const [gateDetail, setGateDetail] = useState<Part<GateView>>({ status: 'idle' })
  useEffect(() => {
    if (!gateWanted || !draftId) return
    const controller = new AbortController()
    setGateDetail((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    readGate(api, styleId, draftId, null, controller.signal)
      .then((gate) => setGateDetail({ status: 'ready', value: gate }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setGateDetail({ status: 'error', problem: readProblem(error) })
      })
    return () => controller.abort()
  }, [api, styleId, gateWanted, draftId, gateKey])
  // B-W2b-237: read while Overview & variants shows (B-TH-261: the GTINs' matrix is on it too); writes through the one queue above.
  // owr-s4-14b: its gate summary is read on every tab — the band's "n things before release" is the ONE count of it.
  const depth = useStyleDepth({ api, style: value, prefix, tab, permissions: session.permissions, gateKey, write: run, reloadStyle: () => void loadStyle() })

  // owr-s4-11 (look SP-19; prototype prod.js Label "Made by"): the factory that makes the product — the product's company, else the
  // company the page works in, by the name the person's session carries.
  // What it costs for every customer, with the small window that types the first price.
  const price = useProductPrice({ api, styleId: tab === 'overview' && value ? styleId : null, companyId: value?.companyId ?? companyId ?? session.companies[0]?.id ?? null, permissions: session.permissions })
  const everyone = price.answer?.everyone
  const factoryName = factoryNameOf(session, value?.companyId ?? companyId) // owr-s4-14c: one function with the Tech pack's CE label
  const model: StyleRecordViewModel = {
    prefix,
    tab,
    can,
    grains,
    companyId,
    factoryName,
    style,
    revisionId,
    bom,
    routing,
    cost,
    costCompare,
    compliance,
    wentOut,
    typeChanges,
    taskPeople,
    libraries,
    materials,
    materialSearch,
    picked,
    leatherFacts,
    leathers,
    bomView,
    costCell,
    save,
    dialog,
    busy,
    notice,
    changed,
    refused,
    // B-TH-261
    personId: session.user.id,
    madeFrom,
    projects: { view: session.permissions.includes('threads.read'), manage: session.permissions.includes('projects.manage') },
    duplicate: duplicate.model,
    bomImport: bomImport.model,
    exporting,
    pieces: pieces.model,
    materialApprovals: approvals.read,
    composition: composition.read,
    prepacks: prepacks.model,
    protectors: protectors.model,
    gallery: gallery.model,
    patternFiles: patternFiles.model,
    // B-W2b-235
    routingDepth: routingDepth.model,
    // B-W2b-241
    bomDepth: bomDepth.model,
    // B-W2b-240
    spec: spec.model,
    // B-W2b-261: the style's sample rounds (Products › Samples & prototypes), read and asked with their own rights.
    samples: { view: session.permissions.includes('sales.samples.view'), manage: session.permissions.includes('sales.samples.manage') },
    // B-W2b-244: the style's changes (Products › Changes & versions), read and raised with their own rights.
    changes: { view: session.permissions.includes('product.changes.view'), request: session.permissions.includes('product.changes.request') },
    // B-W2b-245
    versions: versions.model,
    release: releaseGate.model,
    // owr-s4-8
    asks: asks.model,
    // owr-s4-14b
    history: history.model,
    // owb-pd4
    routeSummary,
    ...(readsOrders ? { orders } : {}),
    ...(grains.price ? { agreed } : {}),
    ...(price.answer && everyone ? { everyone: { price: everyone.price ?? null, others: everyone.others, currency: price.answer.currency, listHref: everyone.list ? `${prefix}/sales/price-lists/${encodeURIComponent(everyone.list.id)}?tab=prices` : null, priced: everyone.no === 'PRICED', notAll: price.answer.notReached > 0, own: price.answer.own.map((row) => ({ ...row, price: row.price ?? null })), ownMore: price.answer.ownMore } } : {}),
    ordersOpen: readsOrders,
    orderPictures, // owr-s5-f5a (rows 7 + 9)
    // owb-pd5
    releasedBom,
    // owr-s4-14b (look SP-1 c / C4): the gate summary (the ONE count of things before release) and, on the Overview, the draft's gate.
    gateSummary: depth.model?.gate,
    gateDetail,
  }

  // B-W2b-283 (FU1:01): read while the Overview shows; saved through the one queue above.
  const markets = useStyleMarkets({ api, style: value, tab, permissions: session.permissions, write: run, reloadStyle: () => void loadStyle() })

  // ---- B-TH-261: the docked thread beside every tab (its Head holds Activity's doors, R-ACT), with threads.read; the print view prints
  // the thread on paper no more (owr-s4-18: no print view). Brand wall (W08, W12, W20, W25, W34): a private-label style's thread is its brand's only (Reply to
  // that brand); our own collection has no party — office notes only, never shared with a customer.
  const record = value ? { type: 'Style', id: value.id, companyId: value.companyId, siteId: null } : null
  const title = value ? `${value.code} · ${value.name}` : ''
  const party = value?.brand ? { id: value.brand.id, name: value.brand.name } : null
  const thread =
    value && record && can.thread ? <OfficeRecordThread docked record={record} title={title} recordLabel={value.code} party={party} partyRole="customer" /> : null
  // ---- end B-TH-261
  // ---- B-TH-280: the style's custom fields at the end of its first tab (Overview & variants), as the old panels drew them above theirs.
  const fields = value && tab === 'overview' ? <RecordCustomFields record={{ type: 'Style', id: value.id }} title={value.code} /> : null
  // ---- end B-TH-280

  // "What is still open": read again when the product, its draft or its papers move.
  const openCard = useStillOpen({
    styleId,
    name: value?.name ?? '',
    version: value && tab === 'overview' ? `${value.version}:${value.revisions.map((row) => `${row.id}.${row.status}`).join(',')}:${price.round}` : null,
    prefix,
    companyId: value?.companyId ?? session.company?.id ?? null,
    mayFill: can.manage || can.draftsEdit,
    hasVersion: (value?.revisions.length ?? 0) > 0,
    brands: can.brands,
    onRelease: () => {
      const draft = value?.revisions.find((row) => row.status === 'DRAFT')
      // Nothing to put into use yet: version 1 begins first.
      if (value && !draft) return setDialog({ kind: 'startRevision' })
      if (draft && draft.id !== revisionId) router.replace(hrefFor('overview', draft.id))
      setDialog({ kind: 'release' })
    },
    onColour: () => setDialog({ kind: 'colourway', colourwayId: null }),
    onPrice: price.open,
    onChanged: reloadAll,
  })

  return (
    <>
      {price.window}
      <StyleRecordView
        model={model}
        stillOpen={value && value.status !== 'ARCHIVED' ? openCard : null}
        made={
          value && tab === 'made' ? (
            <MadeTab
              style={value}
              revisionId={revisionId}
              bom={bom}
              routing={can.routingView ? routing : { status: 'idle' }}
              patterns={patternFiles.model.part.status === 'ready' ? patternFiles.model.part.value.files : null}
              prefix={prefix}
              companyId={companyId}
              onChanged={reloadAll}
              onVersion={showInUse}
            />
          ) : null
        }
        again={value && value.status !== 'ARCHIVED' && can.release && (can.bomManage || can.draftsEdit) ? (version) => <AgainButton styleId={styleId} version={version} onChanged={showInUse} /> : undefined}
        thread={thread}
        fields={fields /* B-TH-280 */}
        depth={
          depth.model && tab === 'overview'
            ? { ...depthSlots(depth.model, depth.actions, value?.skus ?? []), lookAgain: value?.unsureNo ? <ProtectionAgain product={askedOf({ ...value, ...alsoCalled(value) })} onSaid={reloadAll} /> : null, markets: markets.model ? <MarketsCard model={markets.model} actions={markets.actions} /> : null /* B-W2b-283 */ }
            : undefined /* B-W2b-237 */
        }
        techPack={value && tab === 'techpack' ? <TechPackTab style={value} revisionId={revisionId} prefix={prefix} gallery={gallery.model} galleryActions={gallery.actions /* owr-s4-7: the Pins window is the gallery's ONE editor */} /> : null}
        costSheets={value && tab === 'cost' && can.costView ? <CostSheets style={value} revisionId={revisionId} cell={costCell} /> : null /* B-W2b-430 */}
        actions={{
          // B-W2b-245
          versions: versions.actions,
          // Nobody said yet if it protects its rider: answered in the window, and its check is read again.
          release: {
            ...releaseGate.actions,
            protection: (
              <ProtectionAct
                styleId={styleId}
                asked
                onSaid={() => {
                  reloadAll()
                  releaseGate.actions.onRetry?.()
                }}
              />
            ),
          },
          // owr-s4-8
          asks: asks.actions,
          // owr-s4-14b
          history: history.actions,
          pieces: pieces.actions,
          onRetryMaterialApprovals: approvals.reload,
          onRetryComposition: composition.reload,
          prepacks: prepacks.actions,
          protectors: protectors.actions,
          gallery: gallery.actions,
          patternFiles: patternFiles.actions,
          // B-W2b-235
          routingDepth: routingDepth.actions,
          // B-W2b-241
          bomDepth: bomDepth.actions,
          // B-W2b-240
          spec: spec.actions,
          // owb-pd4
          onRetryOrders: () => setOrdersTick((tick) => tick + 1),
          onRetry: () => void loadStyle(),
          ...(price.open ? { onTypePrice: price.open } : {}),
          onReload: reloadAll,
          onDialog: (next) => {
            // A new material search starts empty (never the last dialog's results under an empty box).
            if (next?.kind === 'bomLine' && next.lineId === null) setMaterialSearch({ query: next.query ?? '', results: null, problem: null })
            // W2a: who may keep a task on the style ("Tell Compliance").
            if (next?.kind === 'tellCompliance') {
              setTaskPeople({ status: 'loading' })
              listAssignees(api, { type: 'Style', id: styleId })
                .then((people) => setTaskPeople({ status: 'ready', data: people }))
                .catch((error: unknown) => setTaskPeople({ status: 'error', problem: taskReadProblem(error) }))
            }
            setDialog(next)
          },
          onDismissNotice: () => setNotice(null),
          onRevision: goToRevision,
          onSaveIdentity: (patch) =>
            run(
              async (override) => {
                const style = current()
                if (style) setStyleValue(await updateStyle(api, style, { ...patch, ...(override ? { override } : {}) }))
              },
              { key: 'notice.saved', tone: 'success' },
              t('anyway.change'),
            ),
          onSaveRange: (range) =>
            run(
              async (override) => {
                const style = current()
                if (!style) return
                setStyleValue(await updateStyle(api, style, { ...(range.sizeScaleId !== style.sizeScale.id ? { sizeScaleId: range.sizeScaleId } : {}), sizes: range.sizes, baseSize: range.baseSize, ...(override ? { override } : {}) }))
                loadParts(revisionId)
              },
              { key: 'notice.rangeSaved', tone: 'success' },
              t('anyway.change'),
            ),
          onColourway: (input, colourwayId) =>
            run(async () => {
              const style = current()
              if (!style) return
              if (colourwayId === null) setStyleValue(await addColourway(api, style.id, input))
              else {
                const colourway = style.colourways.find((entry) => entry.id === colourwayId)
                if (!colourway) return
                const patch = { ...(input.code !== colourway.code && !colourway.inUse ? { code: input.code } : {}), name: input.name, colourId: input.colourId, description: input.description }
                setStyleValue(await updateColourway(api, style.id, colourway, patch))
              }
              loadParts(revisionId)
            }, { key: colourwayId === null ? 'notice.colourwayAdded' : 'notice.saved', tone: 'success' }),
          onColourwayStatus: (colourwayId, status) =>
            void run(async () => {
              const style = current()
              const colourway = style?.colourways.find((entry) => entry.id === colourwayId)
              if (!style || !colourway) return
              setStyleValue(await updateColourway(api, style.id, colourway, { status }))
              loadParts(revisionId)
            }, { key: status === 'ARCHIVED' ? 'notice.colourwayArchived' : 'notice.colourwayRestored', tone: 'success' }),
          onGenerate: () => {
            // gh-s4 (glitch hunt ST-3): `run` sets its own notice (none) once the work ends, so a notice set inside the work was never
            // seen: "N SKUs made" is said after it.
            let made: number | null = null
            return run(async () => {
              const style = current()
              if (!style) return
              const answer = await generateSkus(api, style.id, false)
              setStyleValue(answer.style)
              made = answer.skus.length
            }).then((ok) => {
              if (ok && made !== null) setNotice({ key: 'notice.generated', tone: 'success', params: { count: made } })
              return ok
            })
          },
          onSkus: (changes) =>
            run(async () => {
              for (const change of changes) {
                const style = current()
                if (!style) return
                const { skuId, version: _version, ...patch } = change
                // Each SKU with the version the latest answer holds (a row toggle writes one after the other).
                const latest = style.skus.find((sku) => sku.id === skuId)
                setStyleValue(await updateSku(api, style.id, { id: skuId, version: latest?.version ?? change.version }, patch))
              }
            }, { key: 'notice.skusSaved', tone: 'success', params: { count: changes.length } }),
          onRelease: (changeNote) =>
            run(async () => {
              const style = current()
              const target = revisionId ? revisionVersion(revisionId) : null
              if (!style || !target) return
              setBomValue(await releaseRevision(api, style.id, target, changeNote || undefined))
              await loadStyle()
              loadParts(revisionId)
            }, { key: 'notice.released', tone: 'success', params: { revision: revision?.revision ?? 0 } }),
          onStartRevision: (changeNote) =>
            run(
              async (override) => {
                const style = current()
                if (!style) return
                const from = releasedOf(style.revisions) ?? [...style.revisions].sort((a, b) => b.revision - a.revision)[0] ?? null
                const nextId = from ? (await copyRevision(api, style.id, from.id, changeNote || undefined, override)).revision.id : (await startRevision(api, style.id, changeNote || undefined, override)).id
                await loadStyle()
                goToRevision(nextId)
              },
              { key: 'notice.revisionStarted', tone: 'success' },
              t('anyway.start'),
            ),
          onAbandon: (reason) =>
            run(async () => {
              const style = current()
              const draft = style?.revisions.find((entry) => entry.status === 'DRAFT')
              const target = draft ? revisionVersion(draft.id) : null
              if (!style || !target) return
              await obsoleteRevision(api, style.id, target, reason || undefined)
              await loadStyle()
              const released = releasedOf(styleRef.current?.revisions ?? [])
              if (released) goToRevision(released.id)
            }, { key: 'notice.abandoned', tone: 'success' }),
          onArchive: (reason) =>
            run(async () => {
              const style = current()
              if (style) setStyleValue(await archiveStyle(api, style, reason || undefined))
            }, { key: 'notice.archived', tone: 'success' }),
          onReactivate: () =>
            void run(async () => {
              const style = current()
              if (style) setStyleValue(await reactivateStyle(api, style))
            }, { key: 'notice.reactivated', tone: 'success' }),
          onBomView: setBomView,
          onMaterialQuery,
          onLoadMaterial: loadMaterial,
          // Without an answer the picks are the usual words: the material is made all the same.
          onLeatherFacts: () => (leatherFacts ? undefined : void readLeatherFacts(api, companyId).then(setLeatherFacts, () => undefined)),
          onNewMaterial: (thing) => makeThing(api, thing, companyId).then((made) => ({ id: made.id }), (error: unknown) => ({ problem: `bom.new.problem.${isApiError(error) && ['forbidden', 'unavailable'].includes(error.kind) ? error.kind : 'other'}` })),
          onAddLine: (input) => bomWrite((target) => addBomLine(api, styleId, target, input), { key: 'notice.lineAdded', tone: 'success' }),
          onEditLine: (lineId, input) => bomWrite((target) => updateBomLine(api, styleId, target, lineId, input), { key: 'notice.saved', tone: 'success' }),
          onRemoveLine: (lineId) => bomWrite((target) => removeBomLine(api, styleId, target, lineId), { key: 'notice.lineRemoved', tone: 'success' }),
          onLineSizes: (lineId, sizes) => void bomWrite((target) => setBomSizes(api, styleId, target, lineId, sizes)),
          onLineColours: (lineId, colours) => void bomWrite((target) => setBomColours(api, styleId, target, lineId, colours)),
          onHideYield: (pct) => bomWrite((target) => updateRevision(api, styleId, target, { plannedHideYieldPct: pct }), { key: 'notice.saved', tone: 'success' }),
          onSubcontract: (stepId, subcontract) => routingWrite((target) => updateStep(api, styleId, target, stepId, { subcontract }), { key: subcontract ? 'notice.subcontractSaved' : 'notice.inHouse', tone: 'success' }),
          onLoadWorkshops: loadWorkshops,
          onDuplicate: () => {
            const style = styleRef.current
            if (style) duplicate.open({ id: style.id, code: style.code, name: style.name })
          },
          duplicate: duplicate.actions,
          onImportBom: bomImport.open,
          bomImport: bomImport.actions,
          onExportBom: exportFile,
          onSheet: downloadSheet,
          // owr-s4-6 (C6; lead 68 answer 2): Wait and Cost typed in the Materials row write the MATERIAL (every product that uses it); the
          // line's wait comes back with the BOM, its cost with the cost sheet.
          onMaterialWait: (material, days) =>
            run(async () => {
              const answer = await setLeadTime(api, material, days)
              setMaterials((current) => ({ ...current, [answer.id]: answer }))
              if (revisionId) getBom(api, styleId, revisionId).then(setBomValue).catch(() => undefined)
            }, { key: 'notice.materialWaitSaved', tone: 'success', params: { name: materials[material.id]?.name ?? '' } }),
          onMaterialCost: (material, standardCost) =>
            run(async () => {
              const answer = await setStandardCost(api, material, standardCost)
              setMaterials((current) => ({ ...current, [answer.id]: answer }))
              if (revisionId && can.costView) loadCost(revisionId)
            }, { key: 'notice.materialCostSaved', tone: 'success', params: { name: materials[material.id]?.name ?? '' } }),
          // owr-s5-f5 (PRODUCTS row 8; prototype mat.js:75 `prodCeOk`: no toast): "It is checked" — the flag goes once the BOM holds the
          // marks checked (the answer's; the BOM read sends them too).
          onCeChecked: (marks) =>
            run(async () => {
              if (!revisionId) return
              const checked = await markCeChecked(api, styleId, revisionId, marks)
              const current = bomRef.current
              if (current && current.revision.id === revisionId) setBomValue({ ...current, ceChecked: checked })
            }),
          // owr-s4-6 (C9): the product's leathers, all at once; the cost of each leather follows (the cost read again).
          onLeathers: (itemIds) =>
            run(async () => {
              const current = leathers.status === 'ready' ? leathers.value : null
              if (!current) return
              setLeathers({ status: 'ready', value: await putLeathers(api, styleId, current.version, itemIds) })
              if (can.costView && revisionId) loadCost(revisionId)
            }, { key: 'notice.leathersSaved', tone: 'success' }),
          onStep: (stepId, patch) => routingWrite((target) => updateStep(api, styleId, target, stepId, patch)),
          onCostCell: setCostCell,
          onUpload: ({ kind, language, number, file, both }) =>
            run(async () => {
              if (!revisionId) return
              const sha256 = await sha256Of(file)
              let before: string | null = null
              // One PDF for both papers: the same file, once for each of them.
              for (const paper of both ? ([kind, kind === 'USER_INFORMATION' ? 'DECLARATION_OF_CONFORMITY' : 'USER_INFORMATION'] as const) : [kind]) {
                const announced = await announceDocument(api, styleId, { revisionId, kind: paper, language, number: paper === kind ? number : null, originalName: file.name, contentType: 'application/pdf', sizeBytes: file.size, sha256, ...(both ? { holdsBoth: true } : {}) })
                await putToStore(announced.upload, file)
                before ??= leftWith(await confirmDocument(api, styleId, announced.documentId, announced.fileId), 'saidBefore')
              }
              setWentOut(before)
              setCompliance({ status: 'ready', value: await getCompliance(api, styleId, revisionId) })
            }, { key: 'notice.uploaded', tone: 'success' }),
          onTellCompliance: async (draft, key) => {
            setBusy(true)
            try {
              const checklist = checklistLines(draft.checklist).map((text) => ({ text }))
              await createTask(api, { title: draft.title, description: draft.description.trim() || null, record: { type: 'Style', id: styleId }, assigneeId: draft.assigneeId, dueDate: draft.dueDate || null, checklist }, key)
            } catch (error) {
              return taskMakeProblem(error)
            } finally {
              setBusy(false)
            }
            setDialog(null)
            setNotice({ key: 'notice.toldCompliance', tone: 'success' })
            return true
          },
          onTakeBackPaper: (documentId, fileId) => {
            const again = async () => setCompliance({ status: 'ready', value: await getCompliance(api, styleId, revisionId) })
            void run(async () => {
              setWentOut(leftWith((await takeBackDocument(api, styleId, documentId, fileId)).wentOut))
              await again()
            }).then((went) => {
              if (went) doneWithUndo({ message: t('compliance.docs.takenBack'), undo: async (key) => {
                await takeBackDocument(api, styleId, documentId, fileId, true, key)
                setWentOut(null)
              }, onAnswer: () => void again() })
            })
          },
          onAddPapers: () => setAddingPapers(true),
          onPutBackPaper: (documentId, fileId) => {
            const again = async () => setCompliance({ status: 'ready', value: await getCompliance(api, styleId, revisionId) })
            let inForce = true
            void run(async () => {
              inForce = (await takeBackDocument(api, styleId, documentId, fileId, true)).inForce
              setWentOut(null)
              await again()
            }).then((put) => {
              if (put) doneWithUndo({ message: t(inForce ? 'compliance.docs.putBackDone' : 'compliance.docs.putBackOld'), undo: async (key) => setWentOut(leftWith((await takeBackDocument(api, styleId, documentId, fileId, false, key)).wentOut)), onAnswer: () => void again() })
            })
          },
          onDownload: (documentId, fileId) => {
            documentDownload(api, styleId, documentId, fileId)
              .then((download) => {
                const anchor = document.createElement('a')
                anchor.href = storeUrl(download.url)
                anchor.rel = 'noopener'
                document.body.appendChild(anchor)
                anchor.click()
                anchor.remove()
              })
              .catch((error: unknown) => setNotice({ key: readProblem(error), tone: 'danger' }))
          },
          onGarmentTracking: (tracking) =>
            run(async () => {
              const style = current()
              if (style) setStyleValue(await setGarmentTracking(api, style, tracking))
            }, { key: 'notice.trackingSaved', tone: 'success' }),
          onAssignLabel: (templateId) =>
            run(async () => {
              const target = revisionId ? revisionVersion(revisionId) : null
              if (!target) return
              await assignLabel(api, styleId, target, templateId)
              loadParts(revisionId)
              if (can.bomView && revisionId) setBomValue(await getBom(api, styleId, revisionId))
            }, { key: 'notice.labelNamed', tone: 'success' }),
        }}
      />
      {addingPapers ? (
        <AddPaperWindow styleId={styleId} onAdded={() => void getCompliance(api, styleId, revisionId).then((value) => setCompliance({ status: 'ready', value }), () => undefined)} onClose={() => setAddingPapers(false)} />
      ) : null}
      {anyway && (
        <DoItAnywayWindow
          open
          onClose={() => setAnyway(null)}
          warnings={anyway.warnings}
          act={{
            words: anyway.words,
            busy,
            run: (override) => {
              const send = anyway.send
              setAnyway(null)
              send(override)
            },
          }}
        />
      )}
    </>
  )
}
