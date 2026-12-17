'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale } from '../../../lib/i18n/provider'
import { useNewReturnWindow, useReturnsGrid, type ColumnId, type SheetCase } from '../../../lib/returns-grid'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useBrowserNetwork } from '../../../shell/office/use-network'
import { downloadText, liveMatches, useLive } from '../../quality/_shared/hooks'
import { problemKey } from '../../quality/_shared/model'
import { getParty } from '../quotes/api'
import { createRepair, getReturn, listCustomers, listPeople, listRepairs, listReturns, previewRepair, repairCounts, returnCounts, type Person, type RepairRow } from './api'
import { finishReturn, getOutcomes, listArrivedLate } from './depth/api'
import { finishOptionsOf } from './depth/model'
import { BLANK_REPAIR, LIVE_TYPES, newRepairBody, newRepairProblems, refusalOf, repairHref, returnsCan, romeToday, type ReturnsCan } from './model'
import { addressOf, casesCsv, hiddenAfter, hiddenFromStore, hiddenKeyOf, movedTo, namedOf, NO_REPAIRS, queryOf, repairCaseOf, repairsIn, shownRead, type ListAddress, type NamedReturns, type SheetRepairs, type TileCounts } from './sheet'
import type { CloseModel, NewRepairModel, Notice, ReturnsListModel } from './view-model'
import { ReturnsMessages, useWords } from './view/parts'
import { ReturnsShut, ReturnsView } from './view/ReturnsView'

/**
 * `/w/<company>/sales/returns?tab=&view=&q=&party=` (SCR-111), on THE RETURNS SHEET since s4 (N28). The sheet's own read and writer are
 * lib/returns-grid's `useReturnsGrid` (the returns with their rows and both amounts); this page adds the repairs (`GET /sales/repairs`,
 * only with sales.repairs.view) as read-only lines, the tiles (`…/counts` of each, `…/arrived-late`), the returns a filter names, the
 * people's names, and listens to the live stream: rows change in place and flash, the tiles read again. `?new=return` and `?new=repair`
 * open their windows; a new repair opens its page, a new return stays here and flashes. Close goes through `POST …/finish` with the
 * reasons the return's outcomes allow (B-W2b-352).
 */
export function ReturnsPage() {
  return (
    <ReturnsMessages>
      <Door />
    </ReturnsMessages>
  )
}

function Door() {
  const session = useOfficeSession()
  const can = useMemo(() => returnsCan(session.permissions), [session.permissions])
  return can.view ? <ReturnsContainer can={can} /> : <ReturnsShut />
}

const DISMISSED_KEY = 'fw.returns.notices'
/** The address follows Find this long after the last key. */
const SEARCH_MS = 300
/** A burst of live changes reads once. */
const LIVE_MS = 400

type RepairsRead = { readonly of: string; readonly open: readonly RepairRow[]; readonly closed: readonly RepairRow[]; readonly truncated: boolean; readonly people: readonly Person[] }

function ReturnsContainer({ can }: { can: ReturnsCan }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useWords()
  const locale = useLocale()
  const prefix = companyPrefix(session.company?.code ?? '')
  const companyId = session.company?.id ?? session.companies[0]?.id ?? ''
  const me = session.user.id
  const address = useMemo(() => addressOf(params, can.price), [params, can.price])
  const { party } = address // B-TH-201: one customer's returns and repairs (Sales › Reports' drill)
  const offline = useBrowserNetwork() === 'offline'
  const today = romeToday()
  const asked = params?.get('new') ?? null

  const go = useCallback((patch: Partial<ListAddress>, extra: Record<string, string | null> = {}) => router.replace(`${pathname}${queryOf(movedTo(address, patch), extra)}`, { scroll: false }), [router, pathname, address])

  // ---- Find: typed here, the address a moment later; a link or Back that changes the address changes what stands here ----------
  const [q, setQ] = useState(address.q)
  const written = useRef(address.q)
  useEffect(() => {
    if (address.q === written.current) return
    written.current = address.q
    setQ(address.q)
  }, [address.q])
  useEffect(() => {
    if (q.trim() === written.current.trim()) return
    const timer = setTimeout(() => {
      written.current = q.trim()
      go({ q })
    }, SEARCH_MS)
    return () => clearTimeout(timer)
  }, [q, go])

  // ---- the tiles, and the returns a filter names --------------------------------------------------------------------------------
  const [counts, setCounts] = useState<Pick<TileCounts, 'returns' | 'repairs'>>({ returns: null, repairs: null })
  // B-W2b-352: the open returns that arrived after their deadline (undefined: not read yet; null: the read failed).
  const [late, setLate] = useState<(NamedReturns & { readonly count: number }) | null | undefined>(undefined)
  const countsTurn = useRef(0)
  const loadCounts = useCallback(async () => {
    // Only the newest read counts: another customer's answer may come late.
    const turn = ++countsTurn.current
    const newest = () => turn === countsTurn.current
    listArrivedLate(api, 'open')
      .then((answer) => {
        if (!newest()) return
        // B-TH-201: one customer's late returns (their count only when the answer holds them all).
        const rows = party ? answer.rows.filter((row) => row.party?.id === party) : answer.rows
        setLate({ ids: rows.map((row) => row.id), count: party ? rows.length : answer.count, truncated: answer.truncated })
      })
      .catch(() => newest() && setLate(null))
    try {
      const [returnsAnswer, repairsAnswer] = await Promise.all([returnCounts(api, undefined, party), can.repairsView ? repairCounts(api, undefined, party) : Promise.resolve(null)])
      if (newest()) setCounts({ returns: returnsAnswer.counts, repairs: repairsAnswer?.counts ?? null })
    } catch {
      // Not counted now: "—", never an old number as if it were today's.
      if (newest()) setCounts({ returns: null, repairs: null })
    }
  }, [api, can.repairsView, party])
  useEffect(() => {
    void loadCounts()
  }, [loadCounts])

  const name = namedOf(address.view)
  const listed = name === 'toInspect' || name === 'replacement' ? name : null
  const listedOf = `${listed ?? ''}|${party ?? ''}`
  // The returns of "to inspect" and "replacement to send", as the server's own list names them (value null: the read failed).
  const [byName, setByName] = useState<{ readonly of: string; readonly value: NamedReturns | null } | null>(null)
  const loadNamed = useCallback(async () => {
    if (listed === null) return
    try {
      const answer = await listReturns(api, { view: listed, partyId: party })
      setByName({ of: listedOf, value: { ids: answer.returns.map((row) => row.id), truncated: answer.truncated } })
    } catch {
      setByName({ of: listedOf, value: null })
    }
  }, [api, listed, listedOf, party])
  useEffect(() => {
    void loadNamed()
  }, [loadNamed])
  /** The filter's named returns: undefined while they are read, null when that failed. */
  const named = name === null ? undefined : name === 'arrivedLate' ? late : byName?.of === listedOf ? byName.value : undefined

  // ---- the repairs: both lists, so every tab and its count has them ------------------------------------------------------------------
  const [repairRows, setRepairRows] = useState<RepairsRead | null>(null)
  const [repairsFailed, setRepairsFailed] = useState(false)
  const repairsTurn = useRef(0)
  const searched = address.q.trim()
  const loadRepairs = useCallback(async () => {
    if (!can.repairsView) return
    const turn = ++repairsTurn.current
    const of = `${searched}|${party ?? ''}`
    try {
      const [open, closed] = await Promise.all([listRepairs(api, { view: 'open', q: searched, partyId: party }), listRepairs(api, { view: 'closed', q: searched, partyId: party })])
      if (turn !== repairsTurn.current) return
      setRepairRows({ of, open: open.repairs, closed: closed.repairs, truncated: open.truncated || closed.truncated, people: [...open.people, ...closed.people] })
      setRepairsFailed(false)
    } catch {
      if (turn !== repairsTurn.current) return
      // What was read for the same search and customer stays under the words.
      setRepairRows((current) => (current?.of === of ? current : null))
      setRepairsFailed(true)
    }
  }, [api, can.repairsView, searched, party])
  useEffect(() => {
    void loadRepairs()
  }, [loadRepairs])

  // ---- the people's names (owners), the repairs' own among them, and the reader's -------------------------------------------------------
  const [people, setPeople] = useState<readonly Person[]>([])
  useEffect(() => {
    if (!can.people) return
    listPeople(api)
      .then(setPeople)
      .catch(() => setPeople([]))
  }, [api, can.people])
  const names = useMemo<ReadonlyMap<string, string>>(() => new Map([...(repairRows?.people ?? []), ...people, { id: me, name: session.user.displayName }].map((person) => [person.id, person.name])), [people, repairRows, me, session.user.displayName])

  // ---- the sheet ----------------------------------------------------------------------------------------------------------------------------
  const repairs = useMemo<SheetRepairs>(() => {
    if (repairRows === null) return NO_REPAIRS
    const casesOf = (rows: readonly RepairRow[]) => rows.map((row) => repairCaseOf(row, { prefix, people: names, t }))
    return { open: casesOf(repairRows.open), closed: casesOf(repairRows.closed), truncated: repairRows.truncated }
  }, [repairRows, prefix, names, t])
  // The repairs go with the read on screen: a new tab's repairs never stand between the old tab's returns.
  const [readTab, setReadTab] = useState(address.tab)
  const more = useMemo(() => repairsIn(readTab, repairs), [readTab, repairs])
  const sheet = useReturnsGrid({ door: 'office', api, prefix, can, people: names, partyId: party, more }, address.tab, q)
  if (sheet.read && sheet.read.tab !== readTab) setReadTab(sheet.read.tab)
  const read = useMemo(() => (sheet.read === null ? null : shownRead(sheet.read, { view: address.view, named: named ?? null, q: address.q, repairs })), [sheet.read, address.view, address.q, named, repairs])
  const problem = sheet.state === 'failed' || (listed !== null && named === null) ? 'list.failed' : name === 'arrivedLate' && named === null ? 'depth:late.failed' : repairsFailed ? 'list.repairsFailed' : null

  const readAgain = useCallback(() => {
    sheet.retry()
    void loadCounts()
    void loadNamed()
    void loadRepairs()
  }, [sheet.retry, loadCounts, loadNamed, loadRepairs])

  // ---- live: the sheet reads its rows again and flashes them; the page reads its own parts again, a burst once ------------------------------
  const ownReads = useRef({ loadCounts, loadNamed, loadRepairs })
  ownReads.current = { loadCounts, loadNamed, loadRepairs }
  const due = useRef({ returns: false, repairs: false })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const soon = (what: 'returns' | 'repairs') => {
    due.current[what] = true
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const { returns: ofReturns, repairs: ofRepairs } = due.current
      due.current = { returns: false, repairs: false }
      void ownReads.current.loadCounts()
      if (ofReturns) void ownReads.current.loadNamed()
      if (ofRepairs) void ownReads.current.loadRepairs()
    }, LIVE_MS)
  }
  const live = useLive(
    (change) => {
      sheet.onLive(change)
      if (liveMatches(change, LIVE_TYPES)) soon(change.type.startsWith('repair.') ? 'repairs' : 'returns')
    },
    () => {
      sheet.onReconnect()
      soon('returns')
      soon('repairs')
    },
  )

  // ---- notices: one at a time, the most serious first; dismissed by value -------------------------------------------------
  const [receipt, setReceipt] = useState<ReturnsListModel['receipt']>(null)
  const [dismissed, setDismissed] = useState<readonly string[]>([])
  useEffect(() => {
    try {
      setDismissed(JSON.parse(window.sessionStorage.getItem(DISMISSED_KEY) ?? '[]') as string[])
    } catch {
      setDismissed([])
    }
  }, [])
  const notices = useMemo<Notice[]>(() => {
    const out: Notice[] = []
    if (counts.returns && counts.returns.late > 0) out.push({ id: `late:${counts.returns.late}`, tone: 'warning', words: { key: 'notice.late', params: { count: counts.returns.late } }, href: `${prefix}/sales/returns?view=late`, linkWords: { key: 'notice.lateLink' } })
    if (counts.repairs && counts.repairs.toCheck > 0) out.push({ id: `check:${counts.repairs.toCheck}`, tone: 'warning', words: { key: 'notice.toCheck', params: { count: counts.repairs.toCheck } } })
    if (counts.returns && counts.returns.toDecide > 0) out.push({ id: `decide:${counts.returns.toDecide}`, tone: 'info', words: { key: 'notice.toDecide', params: { count: counts.returns.toDecide } } })
    if (counts.repairs && counts.repairs.toShip > 0) out.push({ id: `ship:${counts.repairs.toShip}`, tone: 'info', words: { key: 'notice.toShip', params: { count: counts.repairs.toShip } } })
    if (!can.repairsView) out.push({ id: 'noRepairs', tone: 'info', words: { key: 'notice.noRepairs' } })
    return out.filter((notice) => !dismissed.includes(notice.id))
  }, [counts, can.repairsView, dismissed, prefix])

  // ---- New return or claim (s4, N29: lib/returns-grid's one window) ----------------------------------------------------------
  const ask = useNewReturnWindow({ door: 'office', api, person: me, seesPrices: can.price, offline, companyId, readsCustomers: can.partiesView }, (sent) => {
    sheet.loadNew(sent.id)
    void loadCounts()
  })
  /** Not now: the receipt line says why (a key pressed, a button the sheet draws without a reason). */
  const sayHeld = useCallback((key: string) => setReceipt({ tone: 'warning', words: { key } }), [])
  const openNewReturn = () => (can.manage ? ask.open() : sayHeld('held.right.manage'))

  // ---- New repair -------------------------------------------------------------------------------------------------------------
  const [newRepair, setNewRepair] = useState<NewRepairModel | null>(null)
  const repairKey = useRef<string | null>(null)
  const openNewRepair = useCallback(() => {
    if (!can.repairsManage || offline) return sayHeld(can.repairsManage ? 'held.offline' : 'held.right.repairsManage')
    repairKey.current = newIdempotencyKey()
    setNewRepair({ draft: BLANK_REPAIR, fromLine: null, customers: { items: null, problem: can.partiesView ? null : 'newRepair.customerNoRight' }, preview: null, previewing: false, showProblems: false, busy: false, problem: null, today })
    if (can.partiesView)
      listCustomers(api)
        .then((items) => setNewRepair((current) => (current ? { ...current, customers: { items, problem: null } } : current)))
        .catch((error) => setNewRepair((current) => (current ? { ...current, customers: { items: null, problem: `quality:${problemKey(error)}` } } : current)))
  }, [api, can.partiesView, can.repairsManage, offline, sayHeld, today])

  const lookUpRepair = useCallback(async () => {
    const current = newRepair
    if (!current) return
    setNewRepair({ ...current, previewing: true })
    try {
      const preview = await previewRepair(api, newRepairBody(current.draft, companyId))
      setNewRepair((latest) => (latest ? { ...latest, preview, previewing: false, draft: preview.draft && !latest.draft.partyId ? { ...latest.draft, partyId: preview.draft.partyId } : latest.draft } : latest))
    } catch {
      setNewRepair((latest) => (latest ? { ...latest, previewing: false } : latest))
    }
  }, [api, companyId, newRepair])

  // The preview again while the draft changes (debounced) once it names a garment or a customer.
  const repairDraftKey = newRepair ? JSON.stringify(newRepair.draft) : ''
  useEffect(() => {
    if (!newRepair || (!newRepair.draft.serial.trim() && !newRepair.draft.partyId)) return
    const body = newRepairBody(newRepair.draft, companyId)
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      previewRepair(api, body, controller.signal)
        .then((preview) => setNewRepair((latest) => (latest ? { ...latest, preview } : latest)))
        .catch(() => undefined)
    }, 500)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
    // The draft's text is the dependency.
  }, [api, companyId, repairDraftKey])

  const submitNewRepair = useCallback(async () => {
    const current = newRepair
    if (!current || current.busy) return
    if (newRepairProblems(current.draft).length > 0) {
      setNewRepair({ ...current, showProblems: true })
      return
    }
    setNewRepair({ ...current, busy: true, problem: null })
    try {
      const answer = await createRepair(api, newRepairBody(current.draft, companyId), repairKey.current ?? newIdempotencyKey())
      setNewRepair(null)
      router.push(repairHref(prefix, answer.repair.id, '?created=1'))
    } catch (error) {
      // The preview says by place what stops it (a garment with an open repair, the numbering).
      const preview = await previewRepair(api, newRepairBody(current.draft, companyId)).catch(() => null)
      setNewRepair((latest) => (latest ? { ...latest, busy: false, showProblems: true, preview: preview ?? latest.preview, problem: refusalOf(error) } : latest))
    }
  }, [api, companyId, newRepair, prefix, router])

  // ---- Close return -----------------------------------------------------------------------------------------------------------
  const [close, setClose] = useState<(CloseModel & { id: string }) | null>(null)
  const closeKey = useRef<string | null>(null)
  const submitClose = useCallback(async () => {
    const current = close
    if (!current || current.busy || !current.reason) return
    setClose({ ...current, busy: true, problem: null })
    try {
      const rma = await getReturn(api, current.id)
      const answer = await finishReturn(api, rma, { finishReason: current.reason, reason: current.note.trim() || null }, closeKey.current ?? newIdempotencyKey())
      setClose({ ...current, busy: false, warnings: answer.warnings.length })
      sheet.load(true)
      void loadCounts()
    } catch (error) {
      setClose((latest) => (latest ? { ...latest, busy: false, problem: refusalOf(error) } : latest))
    }
  }, [api, close, sheet.load, loadCounts])

  const openClose = (item: SheetCase) => {
    closeKey.current = newIdempotencyKey()
    // B-W2b-16: what the close would leave behind is read from the record and said before the click; B-W2b-352: the
    // finish reasons the outcomes allow (the suggested one picked).
    setClose({ id: item.id, number: item.number, reason: '', note: '', busy: false, problem: null, warnings: null, pending: null, options: null })
    void Promise.all([getReturn(api, item.id), getOutcomes(api, item.id)])
      .then(([rma, outcomes]) => {
        const options = finishOptionsOf(outcomes, rma)
        const suggested = options.find((option) => option.reason === outcomes.finish.suggested && option.held === null)?.reason ?? ''
        setClose((current) => (current && current.id === item.id ? { ...current, pending: rma.closeWarnings, options, reason: current.reason || suggested } : current))
      })
      .catch((error) => setClose((current) => (current && current.id === item.id ? { ...current, pending: [], options: [], problem: refusalOf(error) } : current)))
  }

  // `?new=return|repair` (a link from elsewhere) opens its window once; then the address forgets it.
  useEffect(() => {
    if (asked === 'return' && !ask.isOpen) openNewReturn()
    if (asked === 'repair' && !newRepair) openNewRepair()
    if (asked) go({}, { new: null })
    // Only when the address asks.
  }, [asked])

  // ---- the columns this person hid, kept in this browser --------------------------------------------------------------------------
  const [hidden, setHidden] = useState<ReadonlySet<ColumnId>>(() => new Set())
  const hiddenNow = useRef(hidden)
  useEffect(() => {
    try {
      hiddenNow.current = hiddenFromStore(window.localStorage.getItem(hiddenKeyOf(me)))
      setHidden(hiddenNow.current)
    } catch {
      // No storage here (a private window): every column.
    }
  }, [me])
  // Called once per column that changed: each from the last one.
  const customise = useCallback(
    (column: ColumnId, shown: boolean) => {
      hiddenNow.current = hiddenAfter(hiddenNow.current, column, shown)
      setHidden(hiddenNow.current)
      try {
        window.localStorage.setItem(hiddenKeyOf(me), JSON.stringify([...hiddenNow.current]))
      } catch {
        // Kept for this visit only.
      }
    },
    [me],
  )

  // ── B-TH-201: the customer's name for the chip — from the cases read, else the customer's record (404 when the person may
  // not open it: then the chip names no one). ──
  const nameInRows = useMemo(() => (party ? (sheet.read?.cases.find((item) => item.customer?.id === party)?.customer?.name ?? null) : null), [party, sheet.read])
  const [looked, setLooked] = useState<{ id: string; name: string | null } | null>(null)
  useEffect(() => {
    if (!party || nameInRows || looked?.id === party) return
    let gone = false
    getParty(api, party)
      .then((found) => !gone && setLooked({ id: party, name: found.legalName }))
      .catch(() => !gone && setLooked({ id: party, name: null }))
    return () => {
      gone = true
    }
  }, [api, party, nameInRows, looked?.id])
  const customer = party ? { id: party, name: nameInRows ?? (looked?.id === party ? looked.name : undefined) } : null
  // ── end B-TH-201 ──

  const model: ReturnsListModel = {
    prefix,
    can,
    address,
    sheet: {
      read,
      loading: sheet.state === 'loading' || (name !== null && named === undefined),
      reloading: sheet.reloading,
      problem,
      acts: sheet.acts,
      flashKeys: sheet.flashKeys,
      offline: offline || live === 'offline',
    },
    q,
    hidden,
    counts: { ...counts, arrivedLate: late?.count ?? null },
    offline,
    notices,
    receipt,
    newReturn: ask,
    newRepair,
    close,
    customer,
  }

  return (
    <ReturnsView
      model={model}
      actions={{
        onAddress: (patch) => go(patch),
        onQ: setQ,
        onRetry: readAgain,
        onNewReturn: openNewReturn,
        onNewRepair: openNewRepair,
        onClose: openClose,
        onCopy: (text) => {
          void navigator.clipboard?.writeText(text).then(
            () => setReceipt({ tone: 'success', words: { key: 'done.copied' } }),
            () => undefined,
          )
        },
        onExport: (cases) => downloadText(t('csv.file', { day: today }), casesCsv(cases, can.price, t, locale)),
        onCustomise: customise,
        onPictureFailed: sheet.renewPictures,
        onDismissNotice: (id) =>
          setDismissed((current) => {
            const next = [...current, id]
            try {
              window.sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(next))
            } catch {
              // Not kept on this device; the notice still goes for now.
            }
            return next
          }),
        onDismissReceipt: () => setReceipt(null),
        onNewRepairDraft: (patch) => setNewRepair((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : current)),
        onNewRepairLookUp: () => void lookUpRepair(),
        onNewRepairSubmit: () => void submitNewRepair(),
        onNewRepairClose: () => setNewRepair(null),
        onCloseDraft: (patch) => setClose((current) => (current ? { ...current, ...patch } : current)),
        onCloseSubmit: () => void submitClose(),
        onCloseDismiss: () => setClose(null),
      }}
    />
  )
}
