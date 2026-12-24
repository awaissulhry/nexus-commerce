'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { INVENTORY_STOCK_VIEW } from '@nexus/factory-domain/inventory/permissions'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { basketNameOf } from '../../../lib/production/basket-name'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { undoRefusalSaid } from '../../../lib/undo/model'
import { useUndo } from '../../../lib/undo/use-undo'
import { useUndoWords } from '../../../lib/undo/words'
import { AddPaperAct } from '../../../record-panels/add-paper/AddPaperAct'
import { LabelsOwed } from '../../../record-panels/labels-owed/LabelsOwed'
import { labelsOfList } from '../../../lib/garment-labels-pdf'
import { WithoutFibres } from '../../../record-panels/without-fibres/WithoutFibres'
import { StandardLabelAct } from '../../../record-panels/standard-label/StandardLabelAct'
import { isStepUpCancelled, liveMatches, useLive, useStepUp } from '../_shared/hooks'
import { failedAgain, failedRead, problemKey, qualityCan, ready, reading, type Notice, type Read } from '../_shared/model'
import { QualityMessages, StepUpDialog } from '../_shared/parts'
import { passBaskets, readCheckBasket, readChecks, sendBack, undoRelease, type CheckBasket, type Checks } from './api'
import { aheadOf, allOf, askedPieces, asksSaid, backMoves, CHECK_EVENTS, CHECK_NS, draftFor, groupsOf, kindOf, labelReasonOf, NEW_DRAFT, orderOf, ordersLacking, orderWaitingFor, outcomeOf, passBody, saidFrom, saidText, SHOW_ALL, stillThere, tabOf, toggled, withoutPapersOf, type Draft, type Outcome, type Show } from './model'
import type { BackState, NotGoodState, QualityCheckAction } from './view/model'
import { QualityCheckView } from './view/QualityCheckView'

/** The typed reasons, in this tab only. */
const KEPT = 'fw-quality-label-said'
const kept = {
  read(): string | null {
    try {
      return window.sessionStorage.getItem(KEPT)
    } catch {
      return null
    }
  },
  write(text: string) {
    try {
      window.sessionStorage.setItem(KEPT, text)
    } catch {
      // A private window: it lives on the page only.
    }
  },
}

/**
 * The Quality check container (`/w/<company>/quality/check`): reads the three lists, and for the baskets chosen their step's list and this
 * reader's rights, or what their signed check still waits for (each). One press sends the baskets with one code; the
 * released ones stand in the toast with their Undo, what still waits or was refused is said on the page. A live change reads the lists
 * again; the choice and its ticks stay while the baskets are there.
 */
export function QualityCheckPage() {
  return (
    <QualityMessages namespaces={[CHECK_NS, 'ds-words']}>
      <QualityCheckContainer />
    </QualityMessages>
  )
}

/** A burst of scans on the floor is one read. */
const LIVE_WAIT_MS = 1500

function QualityCheckContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useT(CHECK_NS)
  const undoWords = useUndoWords()
  const locale = useLocale()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const quality = useMemo(() => qualityCan(session.permissions), [session.permissions])
  const holds = useMemo(() => new Set(session.permissions), [session.permissions])
  const tab = tabOf(params?.get('tab'))
  const asked = params?.get('open') ?? null

  const [checks, setChecks] = useState<Read<Checks>>(reading())
  const [now, setNow] = useState(() => new Date())
  const [show, setShow] = useState<Show>(SHOW_ALL)
  const [chosen, setChosen] = useState<readonly string[]>(() => (asked ? [asked] : []))
  const [draft, setDraft] = useState<Draft>(NEW_DRAFT)
  /** Why pieces go without a garment label: said once for an order, shown again for its next pieces, and kept while this tab is open. */
  const [labelReason, setLabelReason] = useState<string | null>(null)
  const labelSaid = useRef(new Map<string, string>())
  useEffect(() => {
    labelSaid.current = saidFrom(kept.read())
  }, [])
  const keepReason = (orders: readonly string[], reason: string) => {
    for (const id of orders) labelSaid.current.set(id, reason)
    kept.write(saidText(labelSaid.current))
  }
  const [baskets, setBaskets] = useState<Read<readonly CheckBasket[]>>(reading())
  const [notGood, setNotGood] = useState<NotGoodState | null>(null)
  const [back, setBack] = useState<BackState | null>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [round, setRound] = useState(0)
  /** The client id of each basket's press, kept until an answer came. */
  const pressIds = useRef(new Map<string, string>())

  const chosenNow = useRef(chosen)
  const choose = useCallback((next: readonly string[]) => {
    const before = chosenNow.current
    chosenNow.current = next
    setChosen(next)
    setLabelReason(null)
    setDraft((current) => draftFor(current, before, next))
    // The piece stands in the address: back from the page that solves what it waits for, it is still the one chosen.
    const url = new URL(window.location.href)
    if (next.length === 1) url.searchParams.set('open', next[0]!)
    else url.searchParams.delete('open')
    window.history.replaceState(null, '', url)
  }, [])

  // ---- the lists ----
  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const answer = await readChecks(api, signal)
        setChecks(ready(answer))
        setNow(new Date())
        const still = stillThere(askedPieces(chosenNow.current, answer), answer)
        if (still.join() !== chosenNow.current.join()) choose(still)
        setRound((count) => count + 1)
      } catch (error) {
        if (signal?.aborted) return
        setChecks(failedAgain(problemKey(error)))
      }
    },
    [api, choose],
  )
  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    if (timer.current) return
    timer.current = setTimeout(() => {
      timer.current = null
      void load()
    }, LIVE_WAIT_MS)
  }, [load])
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), [])
  const live = useLive((change) => (liveMatches(change, CHECK_EVENTS) ? soon() : undefined), soon)

  // ---- the baskets chosen ----
  const rows = useMemo(() => (checks.value?.waiting ?? []).filter((row) => chosen.includes(row.bundleId)), [checks.value, chosen])
  const kind = rows[0] ? kindOf(rows[0]) : null
  const labelNow = labelReason ?? labelReasonOf(rows, labelSaid.current)
  // Each one: two baskets of one size may differ, one with its labels and one without.
  const wanted = kind === 'CHECK' || kind === 'RELEASE' ? rows.map((row) => row.bundleId) : []
  const wantedKey = wanted.join(',')
  const readFor = useRef('')
  useEffect(() => {
    if (!wantedKey) return setBaskets(reading())
    // The same baskets read again (a live change) keep what stands until the answer; other ones start empty.
    if (readFor.current !== wantedKey) setBaskets(reading())
    readFor.current = wantedKey
    const controller = new AbortController()
    Promise.all(wantedKey.split(',').map((id) => readCheckBasket(api, id, controller.signal)))
      .then((answer) => (controller.signal.aborted ? undefined : setBaskets(ready(answer))))
      .catch((error: unknown) => (controller.signal.aborted ? undefined : setBaskets(failedRead(problemKey(error)))))
    return () => controller.abort()
  }, [api, wantedKey, round])

  // ---- the press ----
  const undoAll = useCallback(
    (released: Outcome['released']) => async (key: string) => {
      let refused: unknown = null
      for (const [index, one] of released.entries()) {
        try {
          await undoRelease(api, one.bundleId, { clientEventId: `${key}.${index}`, releaseId: one.releaseId })
        } catch (error) {
          refused ??= error
        }
      }
      if (refused !== null) throw refused
    },
    [api],
  )

  const press = useCallback(async () => {
    if (rows.length === 0 || baskets.value === null) return
    setBusy(true)
    setNotice(null)
    setOutcome(null)
    const ahead = aheadOf(rows, baskets.value)
    const bodies = rows.map((row) => {
      const id = pressIds.current.get(row.bundleId) ?? newIdempotencyKey()
      pressIds.current.set(row.bundleId, id)
      const basket = baskets.value!.find((one) => one.basket.id === row.bundleId)
      const waits = kindOf(row) === 'RELEASE' ? (basket?.check?.standing?.waits ?? []) : (ahead.get(row.bundleId) ?? [])
      const body = passBody(row, basket, draft, id, { reason: labelNow, waits })
      if (body.override) keepReason([row.workOrderId], body.override.reason)
      return body
    })
    try {
      const { results } = await guard('stepUp.sentence.release', () => passBaskets(api, bodies, labelsOfList(session.company ? { companyId: session.company.id } : {})))
      pressIds.current.clear()
      const codeOf = (bundleId: string) => rows.find((row) => row.bundleId === bundleId)?.code ?? ''
      const done = outcomeOf(results, codeOf)
      setOutcome(done.waits.length + done.problems.length + done.labels.length > 0 ? done : null)
      // The refused ones stay chosen, with what was looked at; the others are done.
      choose(done.problems.map((row) => row.bundleId))
      if (done.released.length > 0) {
        doneWithUndo({
          message: done.released.length === 1 ? t('released', { piece: basketNameOf(done.released[0]!.code) }) : t('releasedMany', { count: done.released.length }),
          undo: undoAll(done.released),
          onAnswer: () => void load(),
        })
      }
      await load()
    } catch (error) {
      if (!isStepUpCancelled(error)) setNotice({ tone: 'danger', key: 'pressFailed' })
    } finally {
      setBusy(false)
    }
  }, [api, baskets.value, choose, doneWithUndo, draft, guard, labelNow, load, rows, t, undoAll])

  const undoOne = useCallback(
    async (bundleId: string, releaseId: string) => {
      setBusy(true)
      try {
        await undoRelease(api, bundleId, { clientEventId: newIdempotencyKey(), releaseId })
        toast(undoWords('undone'), 'success')
      } catch (error) {
        toast(undoRefusalSaid(error, locale, undoWords).map((part) => part.text).join(''), 'danger')
      } finally {
        setBusy(false)
        void load()
      }
    },
    [api, load, locale, toast, undoWords],
  )

  // ---- not good: send back ----
  const backIds = useRef(new Map<string, string>())
  const sendBackNow = useCallback(async () => {
    if (!back) return
    const going = (checks.value?.waiting ?? []).filter((row) => back.bundleIds.includes(row.bundleId))
    const note = [back.word, back.note.trim()].filter(Boolean).join(': ')
    setBusy(true)
    setNotice(null)
    try {
      const said: string[] = []
      let moved = 0
      for (const act of backMoves(going, baskets.value ?? [], back.step)) {
        const id = backIds.current.get(act.toOperationId) ?? newIdempotencyKey()
        backIds.current.set(act.toOperationId, id)
        const answer = await sendBack(api, { ...act, note, clientEventId: id })
        moved += answer.moved
        said.push(...answer.stayWords)
      }
      backIds.current.clear()
      setBack(null)
      setNotGood(null)
      choose(chosen.filter((id) => !back.bundleIds.includes(id)))
      if (moved > 0) toast(t('sentBack', { count: moved }), 'success')
      if (said.length > 0) setNotice({ tone: 'warning', key: 'stayed', detail: [...new Set(said)] })
      await load()
    } catch {
      setNotice({ tone: 'danger', key: 'backFailed' })
    } finally {
      setBusy(false)
    }
  }, [api, back, baskets.value, checks.value, choose, chosen, load, t, toast])

  const onAction = (action: QualityCheckAction): void => {
    switch (action.type) {
      case 'tab':
        return router.replace(action.tab === 'waiting' ? pathname : `${pathname}?tab=${action.tab}`, { scroll: false })
      case 'show':
        return setShow(action.show)
      case 'choose':
        return choose([action.bundleId])
      case 'toggle':
        return choose(toggled(chosen, action.row, checks.value?.waiting ?? []))
      case 'chooseAll':
        return choose(action.on ? allOf(groupsOf(checks.value?.waiting ?? [], show).flatMap((group) => group.rows)) : [])
      case 'draft':
        setNotGood(null)
        return setDraft(action.draft)
      case 'labelReason':
        keepReason(rows.map((row) => row.workOrderId), action.reason)
        return setLabelReason(action.reason)
      case 'notGood':
        return setNotGood(action.state)
      case 'back':
        setNotGood(null)
        setNotice(null)
        backIds.current.clear()
        return setBack(action.state)
      case 'sendBack':
        return void sendBackNow()
      case 'press':
        return void press()
      case 'undo':
        return action.row.bundleId ? void undoOne(action.row.bundleId, action.row.releaseId) : undefined
      case 'dismiss':
        setOutcome(null)
        return setNotice(null)
      case 'retry':
        return void load()
    }
  }

  return (
    <>
      <QualityCheckView
        model={{
          prefix: companyPrefix(session.company?.code ?? ''),
          mayStock: session.permissions.includes(INVENTORY_STOCK_VIEW),
          tab,
          checks,
          live,
          now,
          show,
          chosen,
          baskets,
          draft,
          labelReason: labelNow,
          notGood,
          back,
          busy,
          outcome,
          notice,
          signer: session.user.displayName,
          // Garments released before their label was on them: of the whole company, said above the lists until it is printed.
          labelsOwed: <LabelsOwed on={{ ...(session.company ? { companyId: session.company.id } : {}) }} guard={guard} version={now.getTime()} />,
          // The label made, the lists and the piece are read again: the wait is gone.
          labelAct: (styleId, line) => <StandardLabelAct key={styleId} styleId={styleId} orderId={orderOf(rows)} said={asksSaid((baskets.value ?? []).flatMap(({ check }) => check?.standing?.waits ?? check?.rights?.waits ?? []))} line={line} onMade={() => void load()} />,
          // The paper added, the lists and the piece are read again; every paper in, what the last press said about it is over.
          paperAct: (styleId) => (
            <AddPaperAct
              key={styleId}
              styleId={styleId}
              workOrderId={orderWaitingFor(styleId, rows, baskets.value ?? [], outcome, checks.value?.waiting ?? [])}
              onAdded={(all) => {
                if (all) setOutcome((said) => withoutPapersOf(said, styleId))
                void load()
              }}
            />
          ),
          // Said for the work orders whose labels lack just this, each by its number; their pages are read again.
          fibresAct: (wait) => {
            const orders = ordersLacking(wait, baskets.value ?? [])
            return <WithoutFibres key={orders.join('|')} workOrderIds={orders} orders={[...new Set(rows.filter((row) => orders.includes(row.workOrderId)).map((row) => row.workOrderNumber))]} why={wait.labelWhy} onSaid={() => void load()} />
          },
          mayLabel: { printers: holds.has('print.manage'), sizes: holds.has('product.styles.manage'), labels: holds.has('compliance.labels.manage'), certificates: holds.has('compliance.certificates.manage'), personRecord: holds.has('sales.mtm.record') && holds.has('sales.measurements.view'), personReview: holds.has('sales.mtm.review') && holds.has('sales.measurements.view') },
          can: { orders: holds.has('orders.view') || holds.has('orders.view.own'), workOrders: quality.workOrdersView, bundles: holds.has('production.bundles.view'), record: quality.inspectionsRecord, reverse: quality.garmentsReverse },
        }}
        onAction={onAction}
      />
      <StepUpDialog state={stepUp} onSubmit={submitStepUp} onCancel={cancelStepUp} />
    </>
  )
}
