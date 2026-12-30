'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { downloadText, liveMatches, useLive } from '../../quality/_shared/hooks'
import { failedAgain, failedRead, problemKey, qualityCan, ready, reading, type Notice, type Read } from '../../quality/_shared/model'
import { countEntries, createEntry, listEntries, listReporters, listStyles, previewTrace, type Entry, type PartyOption, type RegisterCounts, type StyleOption, type Trace } from './api'
import {
  addressState,
  addressText,
  blankDraft,
  countsQuery,
  dayInstant,
  draftProblems,
  LIST_MAX,
  PAGE,
  registerCsv,
  todayHere,
  viewQuery,
  type ListDialog,
  type NewEntryDraft,
  type RegisterAddress,
} from './model'
import { RegisterMessages } from './view/parts'
// B-W2b-271: the tiles "Authority notices due or sent" and "Recalls in progress" (B-W2b-260's reads).
import { activeRecalls, noticeTiles, type NoticeTiles, type RecallTiles } from './depth/api'
import { RegisterListView } from './view/RegisterListView'
// B-W2b-357: the header's ⋯ › Accident log.
import { accidentLogLink } from '../../../lib/safety-reports/words'
import { pageDayOf } from '../../../lib/i18n/clock'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * The PPE register's list container (`/w/<company>/compliance/register`, SCR-113): reads the view (`GET
 * /compliance/register` with its view, its filter bar and its search, 50 a page, a larger page on Show more up to the API's
 * 500), the tiles (N33: counted by the database under the same bar and search), adds an entry (with the trace preview first), exports
 * the view or the selection as CSV, and listens to the live stream: changes wait behind "N updates · Show" (rows never
 * move under the cursor). The view, the bar and the search live in the address (an older link's `?status=`, `?kind=`,
 * `?risk=` are read: Today links `?status=OPEN`); `?new=1` opens New entry.
 */
export function RegisterPage() {
  return (
    <RegisterMessages>
      <RegisterContainer />
    </RegisterMessages>
  )
}

// B-W2b-271: a notice or a recall changes the tiles and the two views.
const LIVE_TYPES = ['compliance.register_entry_', 'authority_notice.changed', 'recall.changed']

function RegisterContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useT('register')
  const can = useMemo(() => qualityCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  // N33: the address is the list (before, it was read once: a saved view or Back changed it and not the rows).
  const address = useMemo(() => addressState(params), [params])
  const addressKey = addressText(address)
  // Show more belongs to the list it was pressed on.
  const [pages, setPages] = useState({ of: '', limit: PAGE })
  const limit = pages.of === addressKey ? pages.limit : PAGE
  const [rows, setRows] = useState<Read<readonly Entry[]>>(reading())
  const [loadingMore, setLoadingMore] = useState(false)
  const [pageFull, setPageFull] = useState(false)
  const [tiles, setTiles] = useState<RegisterCounts | null | undefined>(undefined)
  // B-W2b-271: the API's own tiles for authority notices and recalls (null: could not be read).
  const [depthTiles, setDepthTiles] = useState<{ notices: NoticeTiles | null; recalls: RecallTiles | null } | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [selected, setSelected] = useState<readonly string[]>([])
  const [notice, setNotice] = useState<Notice | null>(null)
  const wantsNew = params?.get('new') === '1' && can.registerManage
  const [dialog, setDialog] = useState<ListDialog | null>(wantsNew ? { kind: 'new' } : null)
  const companyId = session.company?.id ?? session.companies[0]?.id ?? ''
  const [draft, setDraft] = useState<NewEntryDraft>(blankDraft(companyId))
  const [styles, setStyles] = useState<Read<readonly StyleOption[]> | null>(null)
  const [parties, setParties] = useState<Read<readonly PartyOption[]> | null>(null)
  const [trace, setTrace] = useState<Read<Trace> | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [showProblems, setShowProblems] = useState(false)
  const createKey = useRef<string | null>(null)
  const request = useRef<AbortController | null>(null)

  // owr-b-40: the ask the rows on screen answer — a failed read of the SAME ask keeps them (the frame says it could not refresh);
  // a new filter never shows old rows.
  const shownAsk = useRef<string | null>(null)
  const load = useCallback(async () => {
    if (!can.registerView) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    const asked = `${addressKey} ${limit}`
    try {
      const answer = await listEntries(api, viewQuery(address, limit), controller.signal)
      if (controller.signal.aborted) return
      setRows(ready(answer))
      shownAsk.current = asked
      setPageFull(answer.length >= limit)
      setAsOf(new Date().toISOString())
      setUpdates(0)
      setSelected((current) => current.filter((id) => answer.some((row) => row.id === id)))
    } catch (error) {
      if (controller.signal.aborted || (error as { name?: string } | null)?.name === 'AbortError') return
      setRows(shownAsk.current === asked ? failedAgain(problemKey(error)) : failedRead(problemKey(error)))
    } finally {
      if (controller === request.current) setLoadingMore(false)
    }
  }, [api, can.registerView, address, addressKey, limit])

  const countsId = useRef(0)
  const loadCounts = useCallback(async () => {
    if (!can.registerView) return
    const id = ++countsId.current
    const counts = await countEntries(api, countsQuery(address)).catch(() => null)
    if (id === countsId.current) setTiles(counts)
  }, [api, can.registerView, address])
  // The words under the two W2b tiles are over the whole register: no filter reads them again.
  const loadHints = useCallback(async () => {
    if (!can.registerView) return
    const [recalls, notices] = await Promise.all([activeRecalls(api).catch(() => null), noticeTiles(api).catch(() => null)])
    setDepthTiles({ notices, recalls: recalls?.tiles ?? null })
  }, [api, can.registerView])
  const loadTiles = useCallback(() => {
    void loadCounts()
    void loadHints()
  }, [loadCounts, loadHints])

  useEffect(() => void load(), [load])
  useEffect(() => void loadCounts(), [loadCounts])
  useEffect(() => void loadHints(), [loadHints])

  const live = useLive(
    (change) => {
      if (liveMatches(change, LIVE_TYPES)) news(change)
    },
    () => {
      void load()
      loadTiles()
    },
  )

  // New entry: the styles and the reporters, once, when the dialog opens (each only with its right).
  useEffect(() => {
    if (dialog?.kind !== 'new') return
    if (styles === null && session.permissions.includes('product.styles.view')) {
      setStyles(reading())
      listStyles(api)
        .then((list) => setStyles(ready(list)))
        .catch((error) => setStyles(failedRead(`quality:${problemKey(error)}`)))
    }
    if (parties === null && can.partiesView) {
      setParties(reading())
      listReporters(api)
        .then((list) => setParties(ready(list)))
        .catch((error) => setParties(failedRead(`quality:${problemKey(error)}`)))
    }
  }, [api, can.partiesView, dialog, parties, session.permissions, styles])

  const replaceAddress = (mutate: (search: URLSearchParams) => void) => {
    const search = new URLSearchParams(params?.toString() ?? '')
    mutate(search)
    const qs = search.toString()
    router.replace(`${pathname}${qs ? `?${qs}` : ''}`, { scroll: false })
  }

  const go = (change: Partial<RegisterAddress>) => {
    if (change.view !== undefined && change.view !== address.view) setRows(reading())
    setSelected([])
    router.replace(`${pathname}${addressText({ ...address, ...change })}`, { scroll: false })
  }

  const openDialog = (next: ListDialog | null) => {
    if (next === null) {
      setDialog(null)
      setDialogProblem(null)
      setShowProblems(false)
      setTrace(null)
      createKey.current = null
      if (params?.get('new')) replaceAddress((search) => search.delete('new'))
      return
    }
    if (next.kind === 'new') {
      setDraft(blankDraft(companyId))
      setTrace(null)
      setShowProblems(false)
      setDialogProblem(null)
    }
    setDialog(next)
  }

  const onDraft = (next: NewEntryDraft) => {
    // A change of what the entry concerns makes the preview stale.
    if (next.styleId !== draft.styleId || next.companyId !== draft.companyId || next.batchNumbers.join() !== draft.batchNumbers.join() || next.serials.join() !== draft.serials.join()) setTrace(null)
    setDraft(next)
    createKey.current = null
  }

  const onTrace = async () => {
    setTrace(reading())
    try {
      setTrace(ready(await previewTrace(api, draft)))
    } catch (error) {
      setTrace(failedRead(isApiError(error) && error.kind === 'invalid' ? 'new.traceRefused' : `quality:${problemKey(error)}`))
    }
  }

  const onCreate = async () => {
    if (draftProblems(draft).length > 0) {
      setShowProblems(true)
      return
    }
    setBusy(true)
    setDialogProblem(null)
    createKey.current ??= newIdempotencyKey()
    try {
      const entry = await createEntry(
        api,
        {
          companyId: draft.companyId,
          styleId: draft.styleId,
          batchNumbers: draft.batchNumbers,
          serials: draft.serials,
          kind: draft.kind,
          partyId: draft.partyId || null,
          reportedAt: dayInstant(draft.reportedOn, todayHere()) ?? null,
          description: draft.description.trim(),
          risk: draft.risk,
          actionTaken: draft.actionTaken.trim() || null,
        },
        createKey.current,
      )
      openDialog(null)
      router.push(`${prefix}/compliance/register/${encodeURIComponent(entry.id)}?created=1`)
    } catch (error) {
      setDialogProblem(isApiError(error) && error.kind === 'not_found' ? 'new.problem.noSeries' : isApiError(error) && error.kind === 'invalid' ? 'new.problem.refused' : `quality:${problemKey(error)}`)
      createKey.current = null
    } finally {
      setBusy(false)
    }
  }

  const onExport = (list: readonly Entry[]) => {
    const day = pageDayOf(new Date())
    downloadText(t('csv.file', { day }), registerCsv(list, t))
    setNotice({ key: 'done.exported', tone: 'success', params: { count: list.length } })
  }

  const onCopy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => setNotice({ key: 'done.copied', tone: 'success', params: { reference: text } }),
      () => undefined,
    )
  }

  return (
    <RegisterListView
      model={{
        prefix,
        can,
        accidentLog: accidentLogLink(prefix, session.permissions),
        rows,
        address,
        limit,
        tiles,
        depthTiles,
        asOf,
        live,
        updates,
        selected,
        notice,
        loadingMore,
        pageFull,
        dialog,
        newEntry: {
          draft,
          companies: session.companies.length > 1 ? session.companies : [],
          styles,
          parties,
          trace,
          busy,
          problem: dialogProblem,
          showProblems,
          today: todayHere(),
        },
      }}
      actions={{
        onAddress: go,
        onMore: () => {
          setLoadingMore(true)
          setPages({ of: addressKey, limit: Math.min(LIST_MAX, limit + PAGE) })
        },
        onRetry: () => {
          setRows(reading())
          void load()
          loadTiles()
        },
        onShowUpdates: () => {
          void load()
          loadTiles()
        },
        onSelect: (ids) => setSelected(ids),
        onDialog: openDialog,
        onOpen: (row) => router.push(`${prefix}/compliance/register/${encodeURIComponent(row.id)}`),
        onExport,
        onCopy,
        onDismissNotice: () => setNotice(null),
        onDraft,
        onTrace: () => void onTrace(),
        onCreate: () => void onCreate(),
      }}
    />
  )
}
