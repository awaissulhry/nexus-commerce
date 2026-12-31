'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { downloadText, useCoalesced, useLive } from '../_shared/hooks'
import type { Replacement } from '../cutting/api'
import { answerOverLimit, approveReduction, askReplacement, getScrap, openReductions, refuseReduction, type OverLimitAnswer, type ScrapRow, type ScrapTiles } from './api'
// F-PR-02: the customer of the address (N33: picked in the filter bar).
import { useProductionParty } from '../_shared/customer/use-customers'
import { addressOf, addressText, askOf, csvOf, leftToReplace, overLimitProblem, phrase, readProblem, replaceBody, replaceHeld, SCRAP_NAMESPACE, scrapCanOf, writeProblem, type ScrapAddress } from './model'
import type { ReplaceDraftModel } from './view/ScrapDialogs'
// B-W2b-126: second quality (MES-133) and a rework's repair (MES-132).
import { getDowngradeOptions, getDowngrades, getRepair, postDowngrade, withdrawDowngrade } from './api'
import { downgradeBody, downgradeHeld, emptyDowngradeDraft, withDowngrades, type SecondTotals } from './model'
import type { DowngradeModel, RepairModel } from './view/SecondDialogs'
import { ScrapView, type ScrapModel } from './view/ScrapView'
// owr-s5-ns-recut-w (no-stops S1b; C56): Make the recut ticket of an open recut request, and the kit's "Do it anyway…" for another shade.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { getRecutOptions, makeRecutTicket } from './api'
import { recutAnywayWords, recutBody, recutChoices, recutFirstSource, recutHeld, recutOpenHeld, recutRefusalWords, recutRequestOf, type RecutDraft } from './model'
import { pageDayOf, pageTimeZone } from '../../../lib/i18n/clock'
import { useUpdates } from '../../../shell/live/use-updates'
import { useAlone } from '../../../lib/alone/use-alone'
import { AloneBeside } from '../../../lib/alone/AloneBeside'

const PAGE = 50

/**
 * `/w/<company>/production/scrap` (SCR-140): the newest rows (at most 500) of the period (`?period=`) that the address's filters
 * keep (N33: asked of the API, before the cut: the filter bar `?f=`, `?view=` the tiles' saved rows, `?group=` a pareto bar in the
 * `?by=` dimension, `?q=`), with the tiles, the open lower-quantity requests (to decide them), 50 shown at a time, the row's detail
 * (`?open=`) and Replace scrapped quantity (`?replace=`), and live scrap, rework and replacement events behind "N
 * updates · Show".
 */
export function ScrapPage() {
  return (
    <WithMessages namespaces={[SCRAP_NAMESPACE, 'lists']}>
      <Container />
    </WithMessages>
  )
}

function Container() {
  const t = useT(SCRAP_NAMESPACE)
  const locale = useLocale()
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/production\/scrap\/?$/, '')
  const held = useMemo(() => scrapCanOf(session.permissions), [session.permissions])
  const address = addressOf(params)
  const customers = useProductionParty()
  // N33: what the address asks the API, in one text (the reads follow it; `now` only moves the period's start).
  const askKey = JSON.stringify(askOf(address, 0))

  const [rows, setRows] = useState<ScrapModel['rows']>({ items: null, problem: null })
  /** N33: the chart's rows: the same filters without the chart's own pressed bar. */
  const [chart, setChart] = useState<readonly ScrapRow[]>([])
  const [tiles, setTiles] = useState<ScrapTiles | null>(null)
  const [reductions, setReductions] = useState<readonly Replacement[]>([])
  const [reductionsUnread, setReductionsUnread] = useState(false)
  const [switched, setSwitched] = useState(0)
  const ownWaits = held.approve && reductions.some((reduction) => reduction.createdBy?.id === session.user.id)
  const alone = useAlone(session.company?.id, ownWaits, switched)
  const approveOwn = alone('production.scrap.approve')
  const can = useMemo(() => ({ ...held, approveOwn }), [held, approveOwn])
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [slow, setSlow] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [chartOpen, setChartOpen] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ScrapModel['problem']>(null)
  const [notice, setNotice] = useState<ScrapModel['notice']>(null)
  const [replace, setReplace] = useState<ReplaceDraftModel | null>(null)
  const [second, setSecond] = useState<SecondTotals | null>(null)
  const [downgrade, setDowngrade] = useState<DowngradeModel | null>(null)
  const [repair, setRepair] = useState<RepairModel | null>(null)
  // owr-s5-ns-recut-w (no-stops S1b): Make the recut ticket (state only: it opens from the row's detail) and its key.
  const [recut, setRecut] = useState<RecutDraft | null>(null)
  const recutKey = useRef<string | null>(null)
  const writeKey = useRef<string | null>(null)
  const readId = useRef(0)

  const go = useCallback((next: Partial<ScrapAddress>) => router.replace(`${pathname}${addressText({ ...address, ...next })}`, { scroll: false }), [router, pathname, address])

  const load = useCallback(async () => {
    if (!can.view) return
    const id = ++readId.current
    try {
      const ask = askOf(address, Date.now())
      // B-W2b-126: the downgrades are their own read; a failed one leaves the scrap rows (its tile says "—").
      const [page, whole, open, downgrades, pressed] = await Promise.all([getScrap(api, ask.list), address.group ? getScrap(api, ask.chart) : null, openReductions(api).catch(() => null), getDowngrades(api, ask.second).catch(() => null), ask.secondPressed ? getDowngrades(api, ask.secondPressed).catch(() => null) : null])
      if (id !== readId.current) return
      setRows({ items: withDowngrades(page.rows, address.view === 'overLimit' ? null : ((ask.secondPressed ? pressed : downgrades)?.downgrades ?? null)), problem: null })
      setChart((whole ?? page).rows)
      setTiles((whole ?? page).tiles)
      setSecond(downgrades?.garments ?? null)
      // Unread: those read before stay, and the page says so.
      if (open) setReductions(open)
      setReductionsUnread(!open)
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setRows({ items: null, problem: readProblem(error) })
    }
  }, [api, can.view, askKey])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => setShown(PAGE), [askKey])

  useEffect(() => {
    setSlow(false)
    const timer = setTimeout(() => setSlow(true), 1000)
    return () => clearTimeout(timer)
  }, [askKey])

  // Replace scrapped quantity follows the address (`?replace=`).
  const fillWhenRead = useRef<string | null>(null)
  useEffect(() => {
    if (address.replace && replace?.rowId !== address.replace) {
      const row = (rows.items ?? []).find((entry) => entry.id === address.replace)
      writeKey.current = newIdempotencyKey()
      setProblem(null)
      setReplace({ rowId: address.replace, draft: { kind: 'RECUT', quantity: String(row ? Math.max(1, leftToReplace(row)) : 1), reason: '' } })
      fillWhenRead.current = row ? null : address.replace
    } else if (address.replace && fillWhenRead.current === address.replace && replace?.draft.quantity === '1' && !replace.draft.reason) {
      // owr-s5-gh-office-p2 (glitch hunt S5-35): opened by a link before the rows were read — once its row is here, the quantity left fills
      // in (as a click from the list gives), unless the person typed meanwhile.
      const row = (rows.items ?? []).find((entry) => entry.id === address.replace)
      if (row) {
        fillWhenRead.current = null
        setReplace({ ...replace, draft: { ...replace.draft, quantity: String(Math.max(1, leftToReplace(row))) } })
      }
    }
    if (!address.replace && replace) setReplace(null)
  }, [address.replace, rows.items])

  // B-W2b-126: Downgrade to second quality follows the address (`?downgrade=`): what the row can still send, read when it opens.
  useEffect(() => {
    if (!address.downgrade) {
      if (downgrade) setDowngrade(null)
      return
    }
    if (downgrade?.rowId === address.downgrade) return
    const row = (rows.items ?? []).find((entry) => entry.id === address.downgrade)
    if (!row) return
    writeKey.current = newIdempotencyKey()
    setProblem(null)
    setDowngrade({ rowId: row.id, options: null, readProblem: null, draft: emptyDowngradeDraft(null) })
    getDowngradeOptions(api, row.source.type === 'SCAN' ? { sourceScanId: row.source.id } : { reworkOrderId: row.source.id })
      .then((options) => setDowngrade((current) => (current?.rowId === row.id ? { ...current, options, draft: emptyDowngradeDraft(options) } : current)))
      .catch((error: unknown) => setDowngrade((current) => (current?.rowId === row.id ? { ...current, readProblem: readProblem(error) } : current)))
  }, [address.downgrade, rows.items])

  // B-W2b-126: a rework row's detail reads its repair at the repair station.
  useEffect(() => {
    const row = address.open ? (rows.items ?? []).find((entry) => entry.id === address.open) : undefined
    if (!row || row.source.type !== 'REWORK' || row.kind === 'SECOND') {
      if (repair) setRepair(null)
      return
    }
    if (repair?.reworkId === row.source.id && repair.value) return
    setRepair({ reworkId: row.source.id, value: null, problem: null })
    getRepair(api, row.source.id)
      .then((value) => setRepair((current) => (current?.reworkId === row.source.id ? { ...current, value } : current)))
      .catch((error: unknown) => setRepair((current) => (current?.reworkId === row.source.id ? { ...current, problem: readProblem(error) } : current)))
  }, [address.open, rows.items])

  const recount = useCoalesced(() => {
    getScrap(api, askOf(address, Date.now()).chart, 1)
      .then((page) => setTiles(page.tiles))
      .catch(() => undefined)
  }, 1200)
  const live = useLive(
    (change) => {
      const scanScrap = change.type === 'production.scan_recorded' && Number(change.fields.scrap ?? change.fields.scrapQuantity ?? 1) > 0
      if (!scanScrap && !/^production\.(rework_|replacement_|scrap_|garments_downgraded|downgrade_withdrawn|repair_scanned)/.test(change.type)) return
      news(change)
      recount()
    },
    () => void load(),
    can.view,
  )

  // ---- writes -------------------------------------------------------------------------------------------------------------------

  const decide = useCallback(
    async (run: () => Promise<unknown>, done: ScrapModel['notice']) => {
      setBusy(true)
      setProblem(null)
      try {
        await run()
        setNotice(done)
        void load()
      } catch (error) {
        setProblem(writeProblem(error))
        setNotice({ tone: 'danger', words: writeProblem(error) })
        // owr-s5-gh-office-p2 (glitch hunt S5-24): a list that half went (one approved, the next refused) is read again, so the screen
        // shows what was decided and a retry never sends the approved one again at its old version.
        void load()
      } finally {
        setBusy(false)
      }
    },
    [load],
  )

  const approve = useCallback(
    (list: readonly Replacement[]) =>
      void decide(async () => {
        for (const reduction of list) await approveReduction(api, reduction.id, { version: reduction.version })
      }, { tone: 'success', words: phrase('notice.approved', { count: list.length }) }),
    [api, decide],
  )

  const refuse = useCallback((reduction: Replacement, note: string) => void decide(() => refuseReduction(api, reduction.id, { version: reduction.version, note }), { tone: 'success', words: phrase('notice.refused') }), [api, decide])

  // Yes or no to a report over the limit: its window closes on the answer; a refusal stays in it, in words, with the rows read again.
  const answer = useCallback(
    async (row: ScrapRow, said: OverLimitAnswer) => {
      setBusy(true)
      setProblem(null)
      try {
        await answerOverLimit(api, row.source.id, said)
        setNotice({ tone: 'success', words: phrase(said.yes ? 'overLimit.notice.yes' : 'overLimit.notice.no', { bundle: row.bundle?.code ?? '—', number: row.workOrder.number }) })
        go({ open: null })
      } catch (error) {
        setProblem(overLimitProblem(error))
      } finally {
        setBusy(false)
        void load()
      }
    },
    [api, go, load],
  )

  const ask = useCallback(async () => {
    const row = (rows.items ?? []).find((entry: ScrapRow) => entry.id === replace?.rowId) ?? null
    if (!row || !replace || replaceHeld(row, replace.draft, can, busy)) return
    const key = writeKey.current ?? newIdempotencyKey()
    writeKey.current = key
    setBusy(true)
    setProblem(null)
    try {
      await askReplacement(api, replaceBody(row, replace.draft), key)
      writeKey.current = null
      setReplace(null)
      setNotice({ tone: 'success', words: phrase(`notice.asked.${replace.draft.kind}`, { count: Number(replace.draft.quantity), number: row.workOrder.number }) })
      go({ replace: null })
      void load()
    } catch (error) {
      writeKey.current = newIdempotencyKey()
      setProblem(writeProblem(error))
    } finally {
      setBusy(false)
    }
  }, [api, rows.items, replace, can, busy, go, load])

  // B-W2b-126: the garments go to second quality instead of scrap.
  const downgradeGo = useCallback(async () => {
    const row = (rows.items ?? []).find((entry: ScrapRow) => entry.id === downgrade?.rowId) ?? null
    if (!row || !downgrade?.options || downgradeHeld(downgrade.options, downgrade.draft, can, busy)) return
    const key = writeKey.current ?? newIdempotencyKey()
    writeKey.current = key
    setBusy(true)
    setProblem(null)
    try {
      await postDowngrade(api, downgradeBody(row, downgrade.draft, downgrade.options), key)
      writeKey.current = null
      setDowngrade(null)
      setNotice({ tone: 'success', words: phrase('second.notice.done', { count: Number(downgrade.draft.quantity), number: row.workOrder.number }) })
      go({ downgrade: null })
      void load()
    } catch (error) {
      writeKey.current = newIdempotencyKey()
      setProblem(writeProblem(error))
    } finally {
      setBusy(false)
    }
  }, [api, rows.items, downgrade, can, busy, go, load])

  const withdraw = useCallback(
    (row: ScrapRow, reason: string) => {
      const target = row.downgrade
      if (!target) return
      void decide(() => withdrawDowngrade(api, target.id, { version: target.version, reason }), { tone: 'success', words: phrase('second.notice.withdrawn', { count: target.quantity, number: row.workOrder.number }) })
    },
    [api, decide],
  )

  // ---- owr-s5-ns-recut-w (no-stops S1b; C56): Make the recut ticket ------------------------------------------------------------------

  /** Opens the window for a row's open recut request (the row's detail closes) and reads what a recut of its bundle can be; null closes. */
  const openRecut = useCallback(
    (target: { readonly rowId: string; readonly replacementId: string } | null) => {
      setProblem(null)
      if (!target) {
        setRecut(null)
        return
      }
      const row = (rows.items ?? []).find((entry) => entry.id === target.rowId)
      const bundle = row?.bundle
      if (!row || !bundle || recutOpenHeld(row, can, busy)) return
      const same = (now: RecutDraft | null) => now?.rowId === row.id && now.replacementId === target.replacementId
      recutKey.current = newIdempotencyKey()
      setRecut({ rowId: row.id, replacementId: target.replacementId, options: null, readProblem: null, source: '', refusal: null, anyway: null })
      go({ open: null })
      getRecutOptions(api, bundle.id)
        .then((options) => setRecut((now) => (now && same(now) ? { ...now, options, source: now.source || recutFirstSource(options) } : now)))
        .catch((error: unknown) => setRecut((now) => (now && same(now) ? { ...now, readProblem: readProblem(error) } : now)))
    },
    [api, rows.items, can, busy, go],
  )

  /**
   * Make the ticket: the request's part, sets and reason, the row's bundle, the lot or end bits (one Idempotency-Key until it is made).
   * 201 → closed, the notice, the rows read again. Warnings alone (`override/`: a lot of another shade, for who may pass it) open the
   * kit's "Do it anyway…", whose act closes it first and sends the same again with `override`; a rule or a hard stop (`refusal/`,
   * `check/`) stays in the window in the server's words; anything else in the page's.
   */
  const recutGo = useCallback(
    async (override?: OverrideInput) => {
      const current = recut
      const row = (rows.items ?? []).find((entry) => entry.id === current?.rowId) ?? null
      const request = current?.options ? recutRequestOf(current.options, current.replacementId) : null
      if (!current || !row?.bundle || !request || recutHeld(current, can, busy)) return
      const same = (now: RecutDraft | null) => now?.rowId === current.rowId && now.replacementId === current.replacementId
      const key = recutKey.current ?? newIdempotencyKey()
      recutKey.current = key
      setBusy(true)
      setProblem(null)
      setRecut((now) => (now && same(now) ? { ...now, refusal: null, anyway: null } : now))
      try {
        const made = await makeRecutTicket(api, recutBody(row, request, current.source, override), key)
        recutKey.current = null
        setRecut(null)
        setNotice(
          made.warnings.length > 0
            ? { tone: 'warning', words: phrase('recut.madeCheck', { number: made.ticket.number, words: made.warnings.map((warning) => warning.message).join(' ') }) }
            : { tone: 'success', words: phrase('recut.made', { number: made.ticket.number }) },
        )
        void load()
      } catch (error) {
        recutKey.current = newIdempotencyKey()
        const warnings = override ? null : overrideWarningsOf(error)
        if (warnings) {
          const lot = current.options ? (recutChoices(current.options).find((choice) => choice.id === current.source)?.lot?.code ?? '') : ''
          const lines = recutAnywayWords(warnings, t, lot)
          setRecut((now) => (now && same(now) ? { ...now, anyway: lines } : now))
        } else {
          const words = recutRefusalWords(error)
          if (words) setRecut((now) => (now && same(now) ? { ...now, refusal: words } : now))
          else setProblem(writeProblem(error))
        }
      } finally {
        setBusy(false)
      }
    },
    [api, rows.items, recut, can, busy, load, t],
  )

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (rows.items ?? []).filter((row) => ids.includes(row.id))
      const header = ['date', 'workOrder', 'bundle', 'operation', 'size', 'part', 'pieces', 'kind', 'reason', 'lot', 'replacement', 'station', ...(can.cost ? ['value', 'currency'] : [])].map((column) => t(`csv.${column}`))
      downloadText(`scrap-${pageDayOf(new Date())}.csv`, csvOf(picked, header, locale, can.cost))
    },
    [rows.items, can.cost, t, locale],
  )

  const model: ScrapModel = {
    prefix,
    can,
    me: session.user.id,
    address,
    customers: customers.state,
    timeZone: pageTimeZone(),
    rows,
    chart,
    tiles,
    reductions,
    reductionsUnread,
    asOf,
    live,
    updates,
    slow,
    shown,
    chartOpen,
    busy,
    problem: address.replace || address.open || address.downgrade || recut ? problem : null,
    notice,
    replace: address.replace ? replace : null,
    second,
    downgrade: address.downgrade ? downgrade : null,
    repair,
    recut,
  }

  return (
    <ScrapView
      model={model}
      alone={<AloneBeside right="production.scrap.approve" of={ownWaits ? session.company?.id : null} onSwitched={() => setSwitched((count) => count + 1)} />}
      actions={{
        onAddress: (next) => {
          setProblem(null)
          go(next)
        },
        onMore: () => setShown((current) => current + PAGE),
        onRetry: () => void load(),
        onShowUpdates: () => void load(),
        onChart: setChartOpen,
        onApprove: approve,
        onRefuse: refuse,
        onAnswer: (row, said) => void answer(row, said),
        onReplace: (rowId) => go({ replace: rowId, open: rowId ? null : address.open }),
        onReplaceDraft: (draft) => setReplace((current) => (current ? { ...current, draft } : current)),
        onAsk: () => void ask(),
        onDowngrade: (rowId) => go({ downgrade: rowId, open: rowId ? null : address.open }),
        onDowngradeDraft: (draft) => setDowngrade((current) => (current ? { ...current, draft } : current)),
        onDowngradeGo: () => void downgradeGo(),
        onWithdraw: withdraw,
        onExport: exportRows,
        onDismissNotice: () => setNotice(null),
        onRecut: openRecut,
        onRecutSource: (source) => {
          setProblem(null)
          setRecut((current) => (current ? { ...current, source, refusal: null } : current))
        },
        onRecutGo: (override) => void recutGo(override),
        onRecutAnywayCancel: () => setRecut((current) => (current ? { ...current, anyway: null } : current)),
      }}
    />
  )
}
