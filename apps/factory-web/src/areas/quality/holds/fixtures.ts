import { createElement, Fragment, useEffect, useState } from 'react'
import { HOLD_FILTERS } from '@nexus/factory-domain/views/filters/lists/quality'
import { readTerm, rowTest, type RowValues } from '@nexus/factory-domain/views/filters/spec'
import { defineDesignScreen } from '../../../lib/design/design-screen'
// B-TH-270 (PL6): the hold's thread docked in its review window (office notes only), as the page mounts OfficeRecordThread.
import { designDockedThread } from '../../_shared/record-frame/fixtures'
import { STEP_UP_CLOSED, type StepUpState } from '../_shared/hooks'
import { failedRead, qualityCan, ready, reading } from '../_shared/model'
import { canFor, inShell, ME, NOW, PREFIX, ROLE_PERMISSIONS, uid, type RoleCase } from '../_shared/fixtures'
import type { Hold, HoldDetail } from './api'
import { CLOSED, COUNTS, DETAIL_CR_VI, DETAIL_MAKER, DETAIL_PLACER, DETAIL_PLACER_MAY, DETAIL_READY, SETTINGS_COMPANY, SETTINGS_DEFAULT, SETTINGS_READ_ONLY, DETAIL_RELEASED, DETAIL_STATEMENT, detailOf, HOLDS, PEOPLE, PREVIEW, PREVIEW_PROBLEMS, PREVIEW_WORK_ORDER, QUARANTINE_PLACE, REASONS, REASON_WORDS, RELEASED } from './demo/fixtures'
import { HOLD_BAR, placeDraftOf, RELEASE_DRAFT, settingsDraftOf, type HoldsAddress, type HoldsDialog, type HoldSettingsDraft, type HoldsListModel, type PlaceDraft, type PlaceModel, type RecordTab, type ReleaseDraft, type View } from './model'
import { PlaceHoldDialog } from './place/view/PlaceHoldDialog'
import { AFFECTED, AFFECTED_PARCELS, AFFECTED_READ_ONLY, BOARD_HOLDS, GENEALOGY, GENEALOGY_EXTEND, GENEALOGY_NOTHING, GENEALOGY_NO_PLACE, GENEALOGY_OTHER_SITE, IN_GROUP } from './demo/fixtures'
import type { ListMode } from '../../../list-frame/w2b/model'
import type { Genealogy } from './depth/api'
import { firstTicks, GENEALOGY_DRAFT, type GenealogyDraft, type GenealogyModel, type HoldsDepthModel, type QuarantineDraft, type QuarantineModel } from './depth/model'
import { HoldsView } from './view/HoldsView'

/**
 * SCR-078 Quality › Holds — made-up data only (DEMO-LOT-…, DEMO-WO-…, DEMO-HIDE-…, Demo people). Each case is a state the
 * Owner reviews: the list with its tiles and the quarantine notice, each tile pressed, a hold in its DetailModal on each
 * tab, every release check failing in turn, the release with its fresh code, refused and done, the bulk release held and
 * allowed, the owner and expected release saved inline, the quarantine move popover, Place hold empty / prefilled from
 * an inspection / with a refused record / refused, Decide in NCR (it opens New NCR), the role cases and every state of a list. In
 * the browser the ticks, the views, the tabs, the dialogs and the drafts work for real (the wrapper keeps them).
 */

interface DesignModel {
  readonly role: RoleCase
  readonly model: HoldsListModel
  /** N33: the filter bar's own term. */
  readonly f?: string
  readonly stepUp?: StepUpState
  readonly place?: PlaceModel
}

const ALL = [...HOLDS, ...RELEASED, ...CLOSED]
const DETAILS: Record<string, HoldDetail> = Object.fromEntries([DETAIL_READY, DETAIL_PLACER, DETAIL_MAKER, DETAIL_STATEMENT, DETAIL_CR_VI, DETAIL_RELEASED].map((detail) => [detail.hold.id, detail]))
// B-W2b-17: the search by number (made-up numbers), the older hold without one.
const SEARCHED = HOLDS.filter((hold) => hold.number?.includes('0093'))
const OLDER = HOLDS.find((hold) => hold.number === null)!
const detailFor = (id: string): HoldDetail => DETAILS[id] ?? detailOf(ALL.find((hold) => hold.id === id) ?? HOLDS[0]!)

/** What the made-up rows answer to the bar (no customer: a hold's row names its goods only). */
const HOLD_VALUES: RowValues<typeof HOLD_FILTERS, Hold> = {
  status: (hold) => hold.status,
  subject: (hold) => hold.subjectType,
  customer: () => null,
  reason: (hold) => hold.reasonCode,
  owner: (hold) => hold.ownerId,
  expected: (hold) => ({ day: hold.expectedReleaseOn, open: hold.status === 'ACTIVE' }),
  placed: (hold) => hold.placedAt.slice(0, 10),
  site: (hold) => hold.siteId,
}

const rowsOf = (view: View): Hold[] => {
  switch (view) {
    case 'open':
      return HOLDS
    case 'mine':
      return HOLDS.filter((hold) => hold.ownerId === ME)
    case 'overdue':
      return HOLDS.filter((hold) => hold.overdue)
    case 'system':
      return HOLDS.filter((hold) => hold.placedBy.kind === 'SYSTEM')
    case 'quarantine':
      return HOLDS.filter((hold) => hold.quarantine === 'ASKED')
    case 'released':
      return RELEASED
    case 'closed':
      return CLOSED
    case 'all':
      return ALL
  }
}

/** B-W2b-114: the depth part of a case (the board mode, the dialogs, the Affected read). */
const depthOf = (role: RoleCase, over: Partial<HoldsDepthModel> = {}): HoldsDepthModel => ({
  mode: 'table',
  canTransfer: (ROLE_PERMISSIONS[role] as readonly string[]).includes('inventory.transfer'),
  genealogy: null,
  affected: null,
  quarantine: null,
  ...over,
})

const genealogyModel = (read: Genealogy | null, over: Partial<GenealogyModel> = {}): GenealogyModel => ({
  open: true,
  start: read ? { type: read.start.type, id: read.start.id, code: read.start.code } : null,
  holdId: read?.extending?.holdId ?? null,
  read: read ? ready(read) : null,
  selected: read ? firstTicks(read) : [],
  affectedOnly: false,
  draft: GENEALOGY_DRAFT,
  reasons: ready(REASONS),
  people: read ? ready(PEOPLE) : null,
  today: '2026-10-29',
  find: { state: 'idle' },
  busy: false,
  problem: null,
  held: null,
  ...over,
})

const quarantineModel = (kind: 'ask' | 'confirm', hold: Hold, over: Partial<QuarantineModel> = {}): QuarantineModel => ({
  dialog: { kind, holdId: hold.id },
  hold,
  detail: ready(detailFor(hold.id)),
  draft: { locationId: QUARANTINE_PLACE.id, code: '' },
  canTransfer: true,
  busy: false,
  problem: null,
  ...over,
})

const list = (over: Partial<HoldsListModel> = {}, role: RoleCase = 'owner'): DesignModel => ({
  role,
  model: {
    prefix: PREFIX,
    me: ME,
    can: canFor(role),
    today: '2026-10-29',
    view: 'open',
    subjectId: null,
    rows: ready(HOLDS),
    truncated: false,
    limit: 50,
    counts: ready(COUNTS),
    reasons: REASON_WORDS,
    people: { [HOLDS[0]!.siteId]: ready(PEOPLE) },
    cells: {},
    asOf: NOW,
    live: 'live',
    updates: 0,
    selected: [],
    details: {},
    depth: depthOf(role),
    ...over,
  },
})

const openOn = (detail: HoldDetail, tab: RecordTab = 'hold') => ({ open: { id: detail.hold.id, detail: ready(detail), tab } })

/** B-TH-270: the hold's made-up thread — its number (an older hold: what it holds), office notes only (a hold is never shared). */
const holdThread = (hold: Hold) => designDockedThread({ recordType: 'QualityHold', record: hold.number ?? `${hold.subjects[0]?.label ?? ''}`, party: null })

const placeModel = (draft: PlaceDraft, over: Partial<PlaceModel> = {}): PlaceModel => ({
  open: true,
  draft,
  preview: draft.ids.length + draft.codes.length > 0 ? ready(PREVIEW) : null,
  reasons: ready(REASONS),
  people: ready(PEOPLE),
  today: '2026-10-29',
  busy: false,
  problem: null,
  held: null,
  ...over,
})

const LOT_DRAFT: PlaceDraft = { ...placeDraftOf({ subjectType: 'Lot', codes: ['DEMO-LOT-0231', 'DEMO-LOT-0233'] }), reasonCode: 'SUPPLIER_CHECK', ownerId: ME, expectedReleaseOn: '2026-10-31', quarantineLocationId: QUARANTINE_PLACE.id }
const FROM_INSPECTION: PlaceDraft = { ...placeDraftOf({ subjectType: 'WorkOrder', subjectIds: [uid('7822', 1)], sourceType: 'Inspection', sourceId: uid('7701', 9), fromLabel: 'inspection DEMO-INS-0009 (failed)' }), reasonCode: 'QUALITY_CHECK' }

function HoldsDesign({ model: design }: { model: DesignModel }) {
  const [view, setView] = useState<View>(design.model.view)
  const [f, setF] = useState(design.f ?? '') // N33: the filter bar
  const [selected, setSelected] = useState<readonly string[]>(design.model.selected)
  const [dialog, setDialog] = useState<HoldsDialog | null>(design.model.dialog ?? null)
  const [open, setOpen] = useState(design.model.open ?? null)
  const [releaseDraft, setReleaseDraft] = useState<ReleaseDraft>(design.model.releaseDraft ?? RELEASE_DRAFT)
  const [assignTo, setAssignTo] = useState<string | null>(design.model.assignTo ?? null)
  const [place, setPlace] = useState<PlaceModel | null>(design.place ?? null)
  const [settingsDraft, setSettingsDraft] = useState<HoldSettingsDraft | null>(design.model.settingsDraft ?? null)
  const [q, setQ] = useState(design.model.q ?? '')
  // B-W2b-114: the board mode, its moves, the hold by genealogy's ticks and fields, the quarantine dialog — real in the browser.
  const [mode, setMode] = useState<ListMode>(design.model.depth?.mode ?? 'table')
  const [steps, setSteps] = useState<Record<string, Hold['nextStep']>>({})
  const [genealogy, setGenealogy] = useState<GenealogyModel | null>(design.model.depth?.genealogy ?? null)
  const [quarantine, setQuarantine] = useState<QuarantineModel | null>(design.model.depth?.quarantine ?? null)
  useEffect(() => {
    setMode(design.model.depth?.mode ?? 'table')
    setSteps({})
    setGenealogy(design.model.depth?.genealogy ?? null)
    setQuarantine(design.model.depth?.quarantine ?? null)
  }, [design])
  useEffect(() => {
    setSettingsDraft(design.model.settingsDraft ?? (design.model.settings?.value ? settingsDraftOf(design.model.settings.value.settings) : null))
    setQ(design.model.q ?? '')
  }, [design])
  useEffect(() => {
    setView(design.model.view)
    setF(design.f ?? '')
    setSelected(design.model.selected)
    setDialog(design.model.dialog ?? null)
    setOpen(design.model.open ?? null)
    setPlace(design.place ?? null)
  }, [design])
  const address: HoldsAddress = { view, subjectType: null, subjectId: null, open: null, tab: 'hold', mode: 'table', f }
  const term = HOLD_BAR.term(address)
  const passes = rowTest<typeof HOLD_FILTERS, Hold>(HOLD_FILTERS, readTerm(HOLD_FILTERS, term, () => true).asks, HOLD_VALUES, design.model.today)
  const changedView = view !== design.model.view || f !== ''
  const settingsRead = design.model.settings ?? (dialog?.kind === 'settings' ? ready(SETTINGS_DEFAULT) : null)
  const model: HoldsListModel = {
    ...design.model,
    view,
    term,
    filtered: f !== '',
    selected,
    details: { ...DETAILS, ...design.model.details },
    dialog,
    open,
    releaseDraft,
    assignTo,
    settingsDraft: settingsDraft ?? (settingsRead?.value ? settingsDraftOf(settingsRead.value.settings) : null),
    settings: settingsRead,
    q,
    rows: (() => {
      const read = q === (design.model.q ?? '') ? (design.model.rows.value && changedView ? ready(rowsOf(view).filter(passes)) : design.model.rows) : ready(rowsOf(view).filter((row) => (row.number ?? '').toLowerCase().includes(q.trim().toLowerCase())))
      return read.value ? ready(read.value.map((row) => (steps[row.id] ? { ...row, nextStep: steps[row.id]! } : row))) : read
    })(),
    depth: {
      ...(design.model.depth ?? depthOf(design.role)),
      mode,
      genealogy,
      quarantine,
      affected: open?.tab === 'affected' ? (design.model.depth?.affected ?? ready(AFFECTED)) : null,
    },
  }
  const hold = open?.detail.value?.hold ?? null
  return inShell(
    '/quality/holds',
    createElement(
      Fragment,
      null,
      createElement(HoldsView, {
        model,
        stepUp: design.stepUp ?? STEP_UP_CLOSED,
        thread: hold && design.model.can.threadsRead ? holdThread(hold) : null,
        actions: {
          onView: (next: View) => {
            const to = { ...address, ...HOLD_BAR.view(address, next) }
            setView(to.view)
            setF(to.f)
            setSelected([])
          },
          onFilter: (next: string) => {
            const to = { ...address, ...HOLD_BAR.change(address, next) }
            setView(to.view)
            setF(to.f)
            setSelected([])
          },
          onSelect: (ids: readonly string[]) => setSelected([...ids]),
          onDialog: setDialog,
          onOpen: (id: string | null) => setOpen(id ? { id, detail: ready(detailFor(id)), tab: open?.tab ?? 'hold' } : null),
          onTab: (tab: RecordTab) => setOpen((current) => (current ? { ...current, tab } : current)),
          onPlace: () => setPlace(placeModel(placeDraftOf(null))),
          onReleaseDraft: setReleaseDraft,
          onAssignTo: setAssignTo,
          onSearch: setQ,
          onSettingsDraft: setSettingsDraft,
          onMode: setMode,
          onNextStep: async (row: Hold, step: Hold['nextStep']) => {
            setSteps((now) => ({ ...now, [row.id]: step }))
            return true
          },
          onGenealogy: (start, holdId) => setGenealogy(genealogyModel(start ? (holdId ? GENEALOGY_EXTEND : GENEALOGY) : null)),
          onQuarantine: (dialog) => {
            const row = ALL.find((entry) => entry.id === dialog.holdId) ?? HOLDS[0]!
            setQuarantine(quarantineModel(dialog.kind, row, { canTransfer: design.model.depth?.canTransfer ?? true }))
          },
          genealogy: {
            onDraft: (draft: GenealogyDraft) => setGenealogy((now) => (now ? { ...now, draft } : now)),
            onSelect: (ids: readonly string[]) => setGenealogy((now) => (now ? { ...now, selected: [...ids] } : now)),
            onAffectedOnly: (on: boolean) => setGenealogy((now) => (now ? { ...now, affectedOnly: on } : now)),
            onFind: () => setGenealogy((now) => (now ? genealogyModel(GENEALOGY, { draft: now.draft }) : now)),
            onClose: () => setGenealogy(null),
          },
          quarantine: {
            onDraft: (draft: QuarantineDraft) => setQuarantine((now) => (now ? { ...now, draft } : now)),
            onClose: () => setQuarantine(null),
          },
        },
      }),
      place ? createElement(PlaceHoldDialog, { model: place, onDraft: (draft: PlaceDraft) => setPlace({ ...place, draft, preview: draft.ids.length + draft.codes.length > 0 ? place.preview ?? ready(PREVIEW) : null }), onClose: () => setPlace(null) }) : null,
    ),
    design.role,
  )
}

const unknownCounts = failedRead<typeof COUNTS>('problem.unavailable')

export const designScreen = defineDesignScreen<DesignModel>({
  screen: 'SCR-078',
  title: 'Holds',
  view: HoldsDesign,
  cases: [
    { id: 'list', label: 'Owner: everything on hold, the tiles, the quarantine notice', model: list(), note: 'A tile is a saved view; its chip shows in the toolbar. No "value on hold" tile: the API serves no value yet. The footer icon holds the keys.' },
    { id: 'tile-overdue', label: 'Tile pressed: overdue', model: list({ view: 'overdue', rows: ready(rowsOf('overdue')) }) },
    { id: 'tile-system', label: 'Tile pressed: placed by the system', model: list({ view: 'system', rows: ready(rowsOf('system')) }) },
    { id: 'tile-mine', label: 'Tile pressed: waiting for my decision', model: list({ view: 'mine', rows: ready(rowsOf('mine')) }) },
    { id: 'tile-quarantine', label: 'Tile pressed: waiting quarantine move (the notice gives way to the list)', model: list({ view: 'quarantine', rows: ready(rowsOf('quarantine')) }) },
    { id: 'filters', label: 'N33: two filters in the bar, the late holds of two kinds of goods', model: { ...list(), f: 'subject:Lot,WorkOrder;expected:late' } },
    { id: 'view-released', label: 'View: released holds (read only)', model: list({ view: 'released', rows: ready(RELEASED) }) },
    { id: 'view-closed', label: 'View: closed in an NCR', model: list({ view: 'closed', rows: ready(CLOSED) }) },
    { id: 'one-record', label: "One record's holds (Q3: from a lot, a work order, an inspection)", model: list({ subjectId: HOLDS[1]!.subjects[0]!.id, rows: ready([HOLDS[1]!]) }) },
    { id: 'quarantine-pop', label: 'The quarantine move popover (asked, not confirmed)', model: list({ moveOpen: HOLDS[0]!.id }), note: "The floor's move task comes with W2b (QHS-078): said in the popover." },
    { id: 'inline-saving', label: 'Inline: owner saving, expected release saved', model: list({ cells: { [`${HOLDS[0]!.id}:owner`]: { state: 'saving' }, [`${HOLDS[1]!.id}:expected`]: { state: 'saved' } } }) },
    { id: 'inline-refused', label: 'Inline: a change refused (someone changed it meanwhile)', model: list({ cells: { [`${HOLDS[0]!.id}:owner`]: { state: 'refused', problem: 'cell.conflict' } } }) },
    { id: 'selection-allowed', label: 'Selection: Release 2 holds allowed, Assign owner, Print tags, Export', model: list({ selected: [HOLDS[0]!.id, HOLDS[6]!.id], details: { [HOLDS[0]!.id]: DETAIL_READY, [HOLDS[6]!.id]: detailOf(HOLDS[6]!) } }) },
    { id: 'selection-held', label: 'Selection: Release 3 held with the reason (one needs a re-inspection, one was placed by you)', model: list({ selected: [HOLDS[0]!.id, HOLDS[1]!.id, HOLDS[4]!.id] }) },
    { id: 'detail-hold', label: 'A hold in its DetailModal: Hold (owner, expected release and note editable)', model: list(openOn(DETAIL_READY)) },
    { id: 'detail-work-order', label: 'A work order on hold: the work orders it holds, overdue', model: list(openOn(DETAIL_MAKER)) },
    { id: 'detail-decision', label: 'Decision: every check met, Release ready', model: list(openOn(DETAIL_READY, 'decision')) },
    { id: 'check-placer', label: 'Decision: you placed it — another person releases', model: list(openOn(DETAIL_PLACER, 'decision')) },
    { id: 'check-maker', label: 'Decision: you made some of the garments; no re-inspection yet', model: list(openOn(DETAIL_MAKER, 'decision')) },
    { id: 'check-statement', label: 'Decision: the floor names stations only — the statement is signed in the release', model: list(openOn(DETAIL_STATEMENT, 'decision')) },
    { id: 'check-cr-vi', label: 'Decision: waiting for a Cr VI PASS', model: list(openOn(DETAIL_CR_VI, 'decision')) },
    // ---- B-TH-270 (PL6, picture 40): the window's tabs 4 → 3, the hold's thread docked in its right column.
    {
      id: 'detail-thread',
      label: 'B-TH-270 · The hold’s thread docked in the window (PL6): office notes only, Activity’s tools in its ⋯',
      model: list(openOn(DETAIL_READY, 'decision')),
      note: 'Hold · Affected · Decision; the thread sits in the window’s right column (~40 % of the 1160 px window) beside every tab, sticky while the tab scrolls. A hold is never shared: office notes only, no "Reply to". Its "⋯" holds Activity’s tools (Add task, Ask a partner to approve, Share with a partner, Followers, Remind me). An old ?tab=activity opens Hold with the thread beside it; J / K and R stay the window’s keys outside the thread.',
    },
    { id: 'detail-no-thread', label: 'B-TH-270 · Without threads.read: the window is the tabs alone (no thread column)', model: list({ ...openOn(DETAIL_READY), can: { ...canFor('owner'), threadsRead: false } }) },
    // ---- end B-TH-270
    { id: 'detail-released', label: 'A released hold: read only', model: list({ view: 'released', rows: ready(RELEASED), ...openOn(DETAIL_RELEASED) }) },
    { id: 'detail-loading', label: 'A hold still reading', model: list({ open: { id: HOLDS[0]!.id, detail: reading(), tab: 'hold' } }) },
    { id: 'detail-error', label: 'A hold that could not be read', model: list({ open: { id: HOLDS[0]!.id, detail: failedRead('problem.unavailable'), tab: 'hold' } }) },
    { id: 'release', label: 'Release: the checks, the note, then the fresh code', model: list({ ...openOn(DETAIL_READY), dialog: { kind: 'release', ids: [HOLDS[0]!.id] } }) },
    { id: 'release-statement', label: 'Release: the signed statement where the floor names stations only', model: list({ ...openOn(DETAIL_STATEMENT), dialog: { kind: 'release', ids: [HOLDS[3]!.id] }, releaseDraft: { note: '', statement: false } }) },
    { id: 'release-step-up', label: 'Release: the fresh code (step-up)', model: { ...list({ ...openOn(DETAIL_READY), dialog: { kind: 'release', ids: [HOLDS[0]!.id] }, busy: true }), stepUp: { open: true, busy: false, sentence: 'release.stepUpSentence', problem: null } }, note: 'The DS step-up dialog; its own words (Cancel, Two-factor code) are still English (named in the notes).' },
    { id: 'release-refused', label: 'Release refused by the API (409: its words under ours)', model: list({ ...openOn(DETAIL_READY), dialog: { kind: 'release', ids: [HOLDS[0]!.id] }, dialogProblem: 'release.refused', dialogLines: ['Re-inspection signed (now: missing for DEMO-WO-0142).'] }) },
    { id: 'release-bulk', label: 'Release 2 holds: one line each, the code asked once', model: list({ selected: [HOLDS[0]!.id, HOLDS[6]!.id], details: { [HOLDS[6]!.id]: detailOf(HOLDS[6]!) }, dialog: { kind: 'release', ids: [HOLDS[0]!.id, HOLDS[6]!.id] } }) },
    { id: 'release-done', label: 'Released: the receipt with the work orders back where they were', model: list({ notice: { key: 'notice.releasedLifted', params: { count: 1, lifted: 1 }, tone: 'success' } }) },
    { id: 'bulk-partly', label: 'A bulk release partly refused: each refusal named', model: list({ notice: { key: 'notice.bulkPartly', params: { done: 1, refused: 1 }, tone: 'warning', detail: ['Work order DEMO-WO-0142: Re-inspection signed (now: missing for DEMO-WO-0142).'] } }) },
    { id: 'assign', label: 'Assign owner to 2 holds of one site', model: list({ selected: [HOLDS[0]!.id, HOLDS[2]!.id], dialog: { kind: 'assign', ids: [HOLDS[0]!.id, HOLDS[2]!.id] }, assignTo: uid('3333', 11) }) },
    { id: 'place', label: 'Place hold: empty', model: { ...list(), place: placeModel(placeDraftOf(null)) } },
    { id: 'place-lots', label: 'Place hold: 2 lots scanned, the preview, reason, owner, quarantine', model: { ...list(), place: placeModel(LOT_DRAFT) } },
    { id: 'place-problems', label: 'Place hold: a code not found and a rejected lot (held with the reason)', model: { ...list(), place: placeModel({ ...LOT_DRAFT, codes: [...LOT_DRAFT.codes, 'DEMO-LOT-9999', 'DEMO-LOT-0190'] }, { preview: ready(PREVIEW_PROBLEMS) }) } },
    { id: 'place-from-inspection', label: 'Place hold from a failed inspection: the work order goes on hold', model: { ...list(), place: placeModel(FROM_INSPECTION, { preview: ready(PREVIEW_WORK_ORDER) }) } },
    { id: 'place-refused', label: 'Place hold refused (400: the fields named)', model: { ...list(), place: placeModel(LOT_DRAFT, { problem: 'place.problem.refused', lines: ['The expected release is today or later.'], fields: ['expectedReleaseOn'] }) } },
    // ---- B-W2b-17: hold numbers, who releases holds (design qh-grid "Hold (HLD-0091)", quality.settings qs-sod / qs-loosen) ----
    { id: 'w2b-numbers', label: 'W2b The Hold column: each hold’s number (a hold placed before numbering shows "—")', model: list({ focusRow: HOLDS.indexOf(OLDER) }), note: 'Numbers come from the company’s HOLD series (HLD-2026-0091 in production; made-up DEMO-HLD-… here).' },
    { id: 'w2b-search', label: 'W2b Find a hold by its number', model: list({ q: '0093', rows: ready(SEARCHED) }) },
    { id: 'w2b-search-none', label: 'W2b A number no hold has (Clear search)', model: list({ q: 'DEMO-HLD-9999', rows: ready([]) }) },
    { id: 'w2b-detail-number', label: 'W2b A hold in its DetailModal: the number first, also in its facts', model: list(openOn(DETAIL_READY)) },
    { id: 'w2b-detail-older', label: 'W2b A hold placed before holds were numbered (said, never a blank)', model: list(openOn(detailOf(OLDER))) },
    { id: 'w2b-placer-may', label: 'W2b Decision: you placed it and your company lets the placer release — said as such', model: list(openOn(DETAIL_PLACER_MAY, 'decision')) },
    { id: 'w2b-release-placer-may', label: 'W2b Release by the person who placed it (the company’s rule allows it)', model: list({ ...openOn(DETAIL_PLACER_MAY), dialog: { kind: 'release', ids: [DETAIL_PLACER_MAY.hold.id] } }) },
    { id: 'w2b-settings', label: 'W2b Who releases holds: the standard rule, the owner may change it (⋯ › Who releases holds…)', model: list({ dialog: { kind: 'settings' }, settings: ready(SETTINGS_DEFAULT) }) },
    { id: 'w2b-settings-loosen', label: 'W2b Letting the placer release: the looser rule asks why (Save held until said)', model: list({ dialog: { kind: 'settings' }, settings: ready(SETTINGS_DEFAULT), settingsDraft: { choice: true, reason: '' } }) },
    { id: 'w2b-settings-reason', label: 'W2b The looser rule with its reason: Save asks a fresh code', model: list({ dialog: { kind: 'settings' }, settings: ready(SETTINGS_DEFAULT), settingsDraft: { choice: true, reason: 'One quality person on the night shift.' } }) },
    { id: 'w2b-settings-step-up', label: 'W2b Who releases holds: the fresh code (step-up)', model: { ...list({ dialog: { kind: 'settings' }, settings: ready(SETTINGS_DEFAULT), settingsDraft: { choice: true, reason: 'One quality person on the night shift.' }, busy: true }), stepUp: { open: true, busy: false, sentence: 'settings.stepUpSentence', problem: null } } },
    { id: 'w2b-settings-company', label: 'W2b Set for this company (the placer may): back to someone else asks nothing', model: list({ dialog: { kind: 'settings' }, settings: ready(SETTINGS_COMPANY), settingsDraft: { choice: false, reason: '' } }) },
    { id: 'w2b-settings-read-only', label: 'W2b A quality inspector reads the rule: Save held with the reason', model: list({ dialog: { kind: 'settings' }, settings: ready(SETTINGS_READ_ONLY) }, 'inspector') },
    { id: 'w2b-settings-refused', label: 'W2b The rule was not saved (someone changed it meanwhile)', model: list({ dialog: { kind: 'settings' }, settings: ready(SETTINGS_DEFAULT), settingsDraft: { choice: true, reason: 'Night shift.' }, dialogProblem: 'settings.conflict', dialogLines: ['QualitySettings changed since it was read.'] }) },
    { id: 'w2b-settings-loading', label: 'W2b Who releases holds: reading the rule', model: list({ dialog: { kind: 'settings' }, settings: reading() }) },
    { id: 'w2b-settings-error', label: 'W2b Who releases holds: the rule could not be read', model: list({ dialog: { kind: 'settings' }, settings: failedRead('problem.unavailable') }) },
    { id: 'w2b-settings-saved', label: 'W2b A receipt: the looser rule saved', model: list({ notice: { key: 'settings.savedLoosened', tone: 'success' } }) },
    { id: 'live-updates', label: 'Live: 3 updates waiting behind Show', model: list({ updates: 3 }), note: 'Rows never move under the cursor.' },
    { id: 'offline', label: 'Offline: the last copy with its time', model: list({ live: 'offline' }) },
    { id: 'more', label: 'More than one page (Show more)', model: list({ rows: ready(Array.from({ length: 60 }, (_, index) => ({ ...HOLDS[index % HOLDS.length]!, id: uid('7899', index + 1) }))) }) },
    { id: 'max', label: 'At the most a list shows (Show more held with its reason)', model: list({ truncated: true, limit: 200, rows: ready(Array.from({ length: 200 }, (_, index) => ({ ...HOLDS[index % HOLDS.length]!, id: uid('7898', index + 1) }))) }) },
    { id: 'keyboard', label: 'Keyboard: j / k on the rows, x selects, the keys in the footer icon', model: list({ focusRow: 2, selected: [HOLDS[1]!.id] }) },
    { id: 'shortcuts', label: 'The keys dialog (?)', model: list({ dialog: { kind: 'shortcuts' } }) },
    { id: 'inspector', label: 'Quality inspector: places, changes and releases', model: list({}, 'inspector') },
    { id: 'production', label: 'Production manager: places and changes; Release held with the reason', model: list(openOn(DETAIL_READY, 'decision'), 'production') },
    { id: 'supervisor', label: 'Floor supervisor: places and changes; Release held with the reason', model: list({ selected: [HOLDS[0]!.id] }, 'supervisor') },
    { id: 'warehouse', label: 'Warehouse: reads what is on hold; every change held with its reason', model: list(openOn(DETAIL_READY), 'warehouse') },
    { id: 'read-only', label: 'Read-only (the template reads holds): sees, changes nothing', model: list({ selected: [HOLDS[0]!.id], can: qualityCan([...ROLE_PERMISSIONS.readOnly, 'quality.holds.view']) }, 'readOnly') },
    { id: 'no-permission', label: 'Sales: no permission (which permission, who grants it)', model: list({}, 'sales') },
    { id: 'loading', label: 'Loading', model: list({ rows: reading(), counts: reading(), asOf: null, live: 'connecting' }) },
    { id: 'error', label: "The API didn't answer (never an empty list; tiles say they could not count)", model: list({ rows: failedRead('problem.unavailable'), counts: unknownCounts, asOf: null, live: 'offline' }) },
    { id: 'empty', label: 'Nothing on hold', model: list({ rows: ready([]), counts: ready({ open: 0, overdue: 0, system: 0, mine: 0, waitingQuarantine: 0 }) }) },
    { id: 'filtered-empty', label: 'A view with nothing in it', model: list({ view: 'overdue', rows: ready([]) }) },
    // ---- B-W2b-114: holds in depth (QHS-075 hold by genealogy, QHS-077 the hold board, QHS-078 the quarantine move) ----
    { id: 'w2b-board', label: 'W2b Board: open holds by next step (lanes with counts and the oldest age; drop on Released opens the release)', model: list({ rows: ready(BOARD_HOLDS), depth: depthOf('owner', { mode: 'board' }) }), note: 'Drag, or Space to pick, arrows, Space to drop. A drop on Released never releases: it opens the release dialog.' },
    { id: 'w2b-board-warehouse', label: 'W2b Board, warehouse: reads the lanes, every drop held with the reason', model: list({ rows: ready(BOARD_HOLDS), depth: depthOf('warehouse', { mode: 'board' }) }, 'warehouse') },
    { id: 'w2b-board-loading', label: 'W2b Board loading', model: list({ rows: reading(), counts: reading(), asOf: null, live: 'connecting', depth: depthOf('owner', { mode: 'board' }) }) },
    { id: 'w2b-board-error', label: 'W2b Board: the holds could not be read (never an empty board)', model: list({ rows: failedRead('problem.unavailable'), counts: unknownCounts, depth: depthOf('owner', { mode: 'board' }) }) },
    { id: 'w2b-board-empty', label: 'W2b Board: nothing on hold', model: list({ rows: ready([]), counts: ready({ open: 0, overdue: 0, system: 0, mine: 0, waitingQuarantine: 0 }), depth: depthOf('owner', { mode: 'board' }) }) },
    { id: 'w2b-board-offline', label: 'W2b Board offline: the last copy with its time', model: list({ rows: ready(BOARD_HOLDS), live: 'offline', depth: depthOf('owner', { mode: 'board' }) }) },
    { id: 'w2b-genealogy-start', label: 'W2b Hold by genealogy: scan or type the suspect lot (t)', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(null) }) }) },
    { id: 'w2b-genealogy-not-found', label: 'W2b Hold by genealogy: the code names no lot or hide', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(null, { draft: { ...GENEALOGY_DRAFT, code: 'DEMO-LOT-9999' }, find: { state: 'none' } }) }) }) },
    { id: 'w2b-genealogy-reading', label: 'W2b Hold by genealogy: reading the tree', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY, { read: reading() }) }) }) },
    { id: 'w2b-genealogy-tree', label: 'W2b Hold by genealogy: the tree with every holdable branch ticked, the summary, the shipped branch offering the PPE register', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY) }) }), note: 'Untick a branch with Space; a held node says why. The action names what it holds.' },
    { id: 'w2b-genealogy-ready', label: 'W2b Hold by genealogy: reason, owner and release date given — "Hold 1 lot, 1 hide, 2 work orders, …" ready', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY, { draft: { ...GENEALOGY_DRAFT, reasonCode: 'SUPPLIER_CHECK', reasonNote: 'The demo tannery warned of a dye batch', ownerId: ME, expectedReleaseOn: '2026-11-05' } }) }) }) },
    { id: 'w2b-genealogy-affected-only', label: 'W2b Hold by genealogy: only the branches that reached a customer', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY, { affectedOnly: true }) }) }) },
    { id: 'w2b-genealogy-other-site', label: 'W2b Hold by genealogy: a site you do not hold at, records you may not see counted', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY_OTHER_SITE) }) }) },
    { id: 'w2b-genealogy-no-place', label: 'W2b Hold by genealogy: the site has no quarantine place (the move is not asked, said before the click)', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY_NO_PLACE, { draft: { ...GENEALOGY_DRAFT, reasonCode: 'QUALITY_CHECK' } }) }) }) },
    { id: 'w2b-genealogy-nothing', label: 'W2b Hold by genealogy: nothing made from it yet (only the lot itself)', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY_NOTHING) }) }) },
    { id: 'w2b-genealogy-refused', label: 'W2b Hold by genealogy refused: a ticked record changed meanwhile (Read the trace again)', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY, { problem: 'genealogy.refusedPicks', lines: ['Shipment DEMO-SH-0031 has left: what has left is the PPE register\'s (a recall), not a hold\'s.'] }) }) }) },
    { id: 'w2b-genealogy-error', label: 'W2b Hold by genealogy: the tree could not be read', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY, { read: failedRead('problem.unavailable') }) }) }) },
    { id: 'w2b-genealogy-extend', label: 'W2b Extend by genealogy: from a hold of the group, what you hold joins it', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY_EXTEND) }) }) },
    { id: 'w2b-genealogy-busy', label: 'W2b Hold by genealogy: placing (held while it works)', model: list({ depth: depthOf('owner', { genealogy: genealogyModel(GENEALOGY, { busy: true, draft: { ...GENEALOGY_DRAFT, reasonCode: 'QUALITY_CHECK' } }) }) }) },
    { id: 'w2b-genealogy-no-right', label: 'W2b Warehouse: holding by genealogy held with the reason', model: list({ depth: depthOf('warehouse', { genealogy: genealogyModel(GENEALOGY, { held: 'held.noPlace' }) }) }, 'warehouse') },
    { id: 'w2b-genealogy-placed', label: 'W2b A receipt: held by genealogy, 4 holds placed (the first opens on Affected)', model: list({ notice: { key: 'genealogy.placed', params: { count: 4, code: 'DEMO-LOT-0231' }, tone: 'success' } }) },
    { id: 'w2b-affected', label: 'W2b Hold › Affected: what it touches by state, its group, Extend hold', model: list(openOn(detailOf(IN_GROUP), 'affected')) },
    { id: 'w2b-affected-loading', label: 'W2b Hold › Affected: reading', model: list({ ...openOn(detailOf(IN_GROUP), 'affected'), depth: depthOf('owner', { affected: reading() }) }) },
    { id: 'w2b-affected-error', label: 'W2b Hold › Affected: could not be read (Try again)', model: list({ ...openOn(detailOf(IN_GROUP), 'affected'), depth: depthOf('owner', { affected: failedRead('problem.unavailable') }) }) },
    { id: 'w2b-affected-read-only', label: 'W2b Hold › Affected, read-only: Extend held with the reason', model: list({ ...openOn(detailOf(IN_GROUP), 'affected'), depth: depthOf('readOnly', { affected: ready(AFFECTED_READ_ONLY) }) }, 'readOnly') },
    { id: 'w2b-affected-parcels', label: 'W2b Hold › Affected of parcels: not traced yet, said', model: list({ ...openOn(detailOf(HOLDS[5]!), 'affected'), depth: depthOf('owner', { affected: ready(AFFECTED_PARCELS) }) }) },
    { id: 'w2b-detail-quarantine', label: 'W2b Hold tab: the group it is part of, where the held stock lies, Confirm the move', model: list(openOn(detailOf(IN_GROUP))) },
    { id: 'w2b-quarantine-ask', label: 'W2b Ask the move to quarantine (a place of the site)', model: list({ depth: depthOf('owner', { quarantine: quarantineModel('ask', HOLDS[6]!) }) }) },
    { id: 'w2b-quarantine-confirm', label: 'W2b Confirm the move with the place code (where the stock lies, what moves, what stays)', model: list({ depth: depthOf('owner', { quarantine: quarantineModel('confirm', HOLDS[0]!) }) }) },
    { id: 'w2b-quarantine-confirm-ready', label: 'W2b Confirm the move: the place scanned, ready', model: list({ depth: depthOf('owner', { quarantine: quarantineModel('confirm', HOLDS[0]!, { draft: { locationId: QUARANTINE_PLACE.id, code: 'demo q 01' } }) }) }) },
    { id: 'w2b-quarantine-confirm-wrong', label: 'W2b Confirm the move: a code that is not a quarantine place (held with the reason)', model: list({ depth: depthOf('owner', { quarantine: quarantineModel('confirm', HOLDS[0]!, { draft: { locationId: QUARANTINE_PLACE.id, code: 'DEMO-A1-RACK-03' } }) }) }) },
    { id: 'w2b-quarantine-confirm-refused', label: 'W2b Confirm refused by the API (its words under ours)', model: list({ depth: depthOf('owner', { quarantine: quarantineModel('confirm', HOLDS[0]!, { draft: { locationId: QUARANTINE_PLACE.id, code: 'DEMO-Q-01' }, problem: 'qmove.refused', lines: ['The move to quarantine is confirmed already.'] }) }) }) },
    { id: 'w2b-quarantine-no-transfer', label: 'W2b Read-only: confirming held (it moves stock: inventory.transfer)', model: list({ depth: depthOf('readOnly', { quarantine: quarantineModel('confirm', HOLDS[0]!, { canTransfer: false }) }) }, 'readOnly') },
    { id: 'w2b-quarantine-reading', label: 'W2b Confirm the move: reading the hold', model: list({ depth: depthOf('owner', { quarantine: quarantineModel('confirm', HOLDS[0]!, { detail: reading() }) }) }) },
    { id: 'w2b-quarantine-confirmed', label: 'W2b A receipt: the goods lie in quarantine; stock at the outside workshop stays', model: list({ notice: { key: 'qmove.confirmedStays', params: { number: 'DEMO-HLD-0091', code: 'DEMO-Q-01', count: 1, stays: 'DEMO-TERZ-P2' }, tone: 'warning' } }) },
  ],
})
