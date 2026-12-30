'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { csvLine, downloadText, isStepUpCancelled, liveMatches, useLive, useStepUp } from '../../quality/_shared/hooks'
import type { Lot } from '../../quality/_shared/lots'
import { failedAgain, failedRead, problemKey, qualityCan, reading, ready, type Notice, type Read } from '../../quality/_shared/model'
import { countLotTests, getSettings, listLotTests, saveSettings, type LabSettings } from './api'
import { crViWord, loosens, lotFiltersOf, lotsCsvRows, lotsQuery, NO_LOT_FILTERS, type ListDialog, type LotFilters, type LotTileRead, type RuleDraft } from './model'
import { lotHref, LotsView } from './view/LotsView'
// B-W2b-267: the W2b views of the page (Supplier declarations, Material profiles, Substance list) and the frame they share.
import { MaterialTestsPage } from './substances/frame/MaterialTestsPage'
import { DepthMessages } from './substances/frame/parts'
import { useLotsDepth } from './substances/frame/use-depth'
import { depthViewOf } from './substances/frame/views'
import { pageDayOf } from '../../../lib/i18n/clock'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * The Tests & substances container (`/w/<company>/compliance/tests`, SCR-054): reads the lots of the address (`GET /quality/lots`:
 * `?view=`, N33 `?f=` the filter bar, `?q=`; 50 a page, Show more), the tiles under the same bar and search
 * (`GET /quality/lots/counts`), the Cr VI evidence rule in force for the company, and listens to the live stream (lot.* and the
 * rule's change: changes wait behind "N updates · Show", rows never move under the cursor). Changing the rule saves at once when it
 * tightens; when it loosens it carries the reason and the fresh code (step-up).
 */
export function LotsPage() {
  // B-W2b-267: `?view=declarations|profiles|substances` is a W2b view with its own container; every other address is Lot tests.
  const depthView = depthViewOf(useSearchParams())
  if (depthView) return <MaterialTestsPage view={depthView} />
  return (
    <DepthMessages>
      <LotsContainer />
    </DepthMessages>
  )
}

function LotsContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useT('lab')
  const can = useMemo(() => qualityCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const companyId = session.company?.id ?? null
  const filters = useMemo(() => lotFiltersOf(params), [params])
  const [rows, setRows] = useState<Read<Lot[]>>(reading())
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [tiles, setTiles] = useState<LotTileRead>(undefined)
  const [rule, setRule] = useState<Read<LabSettings>>(reading())
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [selected, setSelected] = useState<readonly string[]>([])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [dialog, setDialog] = useState<ListDialog | null>(null)
  const [pick, setPick] = useState<Read<Lot[]>>(reading())
  const [pickQuery, setPickQuery] = useState('')
  const [ruleDraft, setRuleDraft] = useState<RuleDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const request = useRef<AbortController | null>(null)
  const depth = useLotsDepth(prefix) // B-W2b-267: the view switch, the W2b tiles, two ⋯ items

  // owr-b-40: the ask the rows on screen answer — a failed read of the SAME ask keeps them (the frame says it could not refresh);
  // a new filter never shows old rows.
  const shownAsk = useRef<string | null>(null)
  const load = useCallback(async () => {
    if (!can.lotsView) return
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setLoadingMore(false)
    const askKey = JSON.stringify(filters)
    if (shownAsk.current !== askKey) setNextCursor(null) // N33: "Show more" waits for the new filter's own first page
    try {
      const page = await listLotTests(api, filters, null, 50, controller.signal)
      if (controller.signal.aborted) return
      setRows(ready(page.lots))
      shownAsk.current = askKey
      setNextCursor(page.nextCursor)
      setAsOf(new Date().toISOString())
      setUpdates(0)
      setSelected((current) => current.filter((id) => page.lots.some((row) => row.id === id)))
    } catch (error) {
      if (controller.signal.aborted || (error as { name?: string } | null)?.name === 'AbortError') return
      setRows(shownAsk.current === askKey ? failedAgain(problemKey(error)) : failedRead(problemKey(error)))
    }
  }, [api, can.lotsView, filters])

  // Show more: the next page under the rows on screen, only while the same ask is on screen.
  const loadMore = async () => {
    const controller = request.current
    if (!nextCursor || loadingMore || !controller) return
    setLoadingMore(true)
    try {
      const page = await listLotTests(api, filters, nextCursor, 50, controller.signal)
      if (controller !== request.current || controller.signal.aborted) return
      setRows((current) => ready([...(current.value ?? []), ...page.lots]))
      setNextCursor(page.nextCursor)
      setLoadingMore(false)
    } catch (error) {
      if (controller !== request.current || controller.signal.aborted) return
      setLoadingMore(false)
      setNotice({ key: 'list.moreFailed', tone: 'warning' })
    }
  }

  const tilesId = useRef(0)
  const loadTiles = useCallback(async () => {
    if (!can.lotsView) return
    const id = ++tilesId.current
    const counts = await countLotTests(api, filters).catch(() => null)
    if (id === tilesId.current) setTiles(counts)
  }, [api, can.lotsView, filters])

  const loadRule = useCallback(async () => {
    if (!can.lotsView) return
    try {
      setRule(ready(await getSettings(api, companyId)))
    } catch (error) {
      setRule(failedAgain(problemKey(error)))
    }
  }, [api, can.lotsView, companyId])

  useEffect(() => void load(), [load])
  useEffect(() => void loadTiles(), [loadTiles])
  useEffect(() => void loadRule(), [loadRule])

  const live = useLive(
    (change) => {
      if (liveMatches(change, ['lot.'])) news(change)
      if (liveMatches(change, ['quality.settings_changed'])) void loadRule()
    },
    () => {
      void load()
      void loadTiles()
      void loadRule()
    },
  )

  const setFilters = (next: LotFilters) => {
    setSelected([])
    router.replace(`${pathname}${lotsQuery(next)}`, { scroll: false })
  }

  const openDialog = (next: ListDialog | null) => {
    setDialog(next)
    setDialogProblem(null)
    if (next?.kind === 'rule') setRuleDraft(rule.value ? { rule: rule.value.crViEvidenceRule, reason: '' } : null)
    if (next?.kind === 'pick') {
      setPick(reading())
      setPickQuery('')
      listLotTests(api, { ...NO_LOT_FILTERS, view: 'waiting' }, null, 200)
        .then((page) => setPick(ready(page.lots)))
        .catch((error) => setPick(failedRead(problemKey(error))))
    }
  }

  const saveRule = async () => {
    const current = rule.value
    if (!current || !ruleDraft || ruleDraft.rule === current.crViEvidenceRule) return
    const loosening = loosens(current.crViEvidenceRule, ruleDraft.rule)
    setBusy(true)
    setDialogProblem(null)
    try {
      const saved = await guard('stepUp.loosen', () => saveSettings(api, { companyId, rule: ruleDraft.rule, version: current.version, reason: loosening ? ruleDraft.reason.trim() : null }))
      setRule(ready(saved))
      setDialog(null)
      setNotice({ key: loosening ? 'done.ruleLoosened' : 'done.ruleTightened', tone: 'success' })
      void loadTiles()
    } catch (error) {
      if (isStepUpCancelled(error)) setDialogProblem('rule.problem.cancelled')
      else if (isApiError(error) && error.kind === 'conflict') {
        setDialogProblem('rule.problem.conflict')
        void loadRule()
      } else if (isApiError(error) && error.kind === 'forbidden') setDialogProblem('rule.problem.forbidden')
      else if (isApiError(error) && error.kind === 'invalid') setDialogProblem('rule.problem.invalid')
      else setDialogProblem('rule.problem.failed')
    } finally {
      setBusy(false)
    }
  }

  const exportRows = (lots: readonly Lot[]) => {
    const header = [t('csv.lot'), t('csv.itemCode'), t('csv.itemName'), t('csv.status'), t('csv.crVi'), t('csv.value'), t('csv.limit'), t('csv.evidence'), t('csv.tested'), t('csv.received'), t('csv.hold')]
    const lines = lotsCsvRows(lots, header, {
      status: (lot) => t(`status.${lot.qualityStatus}`),
      crVi: (lot) => t(`crVi.${crViWord(lot)}`),
      evidence: (lot) => (lot.crVi.evidence ? t(`evidence.${lot.crVi.evidence}`) : ''),
    }).map(csvLine)
    downloadText(`lots-${pageDayOf(new Date())}.csv`, lines.join('\r\n'))
    setNotice({ key: 'done.exported', params: { count: lots.length }, tone: 'success' })
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice({ key: 'done.copied', params: { code: text }, tone: 'success' })
    } catch {
      setNotice({ key: 'done.copyFailed', tone: 'warning' })
    }
  }

  return (
    <LotsView
      depth={depth}
      model={{
        prefix,
        can,
        filters,
        rows,
        nextCursor,
        loadingMore,
        tiles,
        rule,
        asOf,
        live,
        updates,
        selected,
        notice,
        dialog,
        pick,
        pickQuery,
        ruleDraft,
        busy,
        dialogProblem,
        stepUp,
      }}
      actions={{
        onFilters: setFilters,
        onMore: () => void loadMore(),
        onRetry: () => void load(),
        onRetryRule: () => void loadRule(),
        onShowUpdates: () => {
          void load()
          void loadTiles()
        },
        onSelect: (ids) => setSelected([...ids]),
        onOpen: (lot) => router.push(lotHref(prefix, lot.id)),
        onDialog: openDialog,
        onPickQuery: setPickQuery,
        onPick: (lot) => router.push(lotHref(prefix, lot.id, 'tab=results&act=result')),
        onRuleDraft: setRuleDraft,
        onSaveRule: () => void saveRule(),
        onExport: exportRows,
        onCopy: (text) => void copy(text),
        onDismissNotice: () => setNotice(null),
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
      }}
    />
  )
}
