'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PromiseReasonCode } from '@nexus/factory-domain/sales/portal-orders/promise'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveBus } from '../../../../shell/live/use-live'
import { useCoalesced } from '../../_shared/hooks'
import { changePromise, getOrder } from '../../../sales/orders/api'
import { answerLate, keepPhoto, readFromTheFloor, sharePhoto, type FromTheFloor } from '../api'
import { BASKETS_NAMESPACE, BASKETS_NAMESPACES } from '../model'
import { FromTheFloorView } from './from-the-floor/FromTheFloorView'
// The base's slot rule (as OrderTeamPart / OrderStructurePart): no office session (a server-drawn page, a test) → draw nothing.
import { useOfficeOrNull } from '../../teams/use-office'
import { mayAnswerLate, promiseReasonFor, proposedPromise, shareInOrder } from './from-the-floor/model'
import { PromiseWindow, type PromiseWindowModel } from './from-the-floor/PromiseWindow'

/**
 * SLOT — owner: S5 (owb-fl9); placed by the base (owb-b5 w5.5) with its FINAL export name and props, filled by fl9 step 4: the part
 * "From the floor" (floor photos with Share with the customer / Keep inside, Will be late with The date holds / Change the promise…).
 * MOUNTED by the base in the office order page's Production tab (areas/sales/orders/record/view/ProductionTab.tsx), right after Work
 * orders (the baskets). Office only: the customer never reaches it.
 * owr-s5-29 step 2: drawn as the design's card (FromTheFloorView, the shared section kit — whose words are the order page's `orders`
 * catalogue, loaded beside this part's); nothing before the order has started (the read's `started`); "Changed on the floor" left it.
 * owr-s5-29 step 4: Keep inside calls the server (stored; it was page memory, gone after a reload).
 * owr-s5-32 step 4: Share / Keep inside show for who the SERVER says may decide on THIS order (the read's `mayDecide`; the view reads it),
 * never from the session's permissions; Share (and Share all, once per photo) calls the S5 share command, no longer the generic use-on.
 */
export interface FromTheFloorPartProps {
  /** The company the page works in (the session's). */
  readonly companyId: string
  /** The order (SalesOrder id). */
  readonly orderId: string
}

export function FromTheFloorPart(props: FromTheFloorPartProps) {
  if (!useOfficeOrNull()) return null
  return (
    <WithMessages namespaces={PART_NAMESPACES}>
      <Part {...props} />
    </WithMessages>
  )
}

/** owr-s5-29 step 3: the busy key of Share all (every act of the card waits while it runs). */
const SHARE_ALL = 'share-all'

/** The part's words and the section kit's (lib/record-sections/Kit reads `orders`: its ⓘ label, its failed line). */
const PART_NAMESPACES = [...BASKETS_NAMESPACES, 'orders'] as const

const problemOf = (error: unknown, fallback: string): string => {
  if (!isApiError(error)) return fallback
  const refusal = error.issues.find((issue) => issuePath(issue).startsWith('refusal/'))
  return refusal?.message || fallback
}

function Part({ orderId }: FromTheFloorPartProps) {
  const t = useT(BASKETS_NAMESPACE)
  const api = useOfficeApi()
  const { permissions } = useOfficeSession()
  const [read, setRead] = useState<FromTheFloor | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [promise, setPromise] = useState<(PromiseWindowModel & { lateId: string; version: number | null }) | null>(null)

  const turn = useRef(0)
  const load = useCallback(() => {
    // Asked again meanwhile: the older answer says nothing any more. One that did not come leaves what is shown.
    const mine = ++turn.current
    readFromTheFloor(api, orderId)
      .then((value) => {
        if (mine !== turn.current) return
        setRead(value)
        setState('ready')
      })
      .catch(() => mine === turn.current && setState((now) => (now === 'ready' ? now : 'failed')))
  }, [api, orderId])

  useEffect(() => load(), [load])
  // A leader says "it will be late" or takes it back, a colleague answers it elsewhere: no version of the order says so.
  const again = useCoalesced(load)
  useLiveBus({ onChange: (change) => void (change.type === 'production.basket_late_changed' && again()), onReconnect: load })

  const run = async (key: string, work: () => Promise<unknown>) => {
    if (busy) return
    setBusy(key)
    setProblem(null)
    try {
      await work()
      load()
    } catch (error) {
      setProblem(problemOf(error, t('window.failed')))
    } finally {
      setBusy(null)
    }
  }

  // owr-s5-29 step 3 (P fplus.js:214 fphShareAll): one share per waiting photo, in order; busy while it runs; the first refusal stops the
  // rest and is said; the card reads again either way (what went shows as shared).
  const shareAll = async (fileIds: readonly string[]) => {
    if (busy) return
    setBusy(SHARE_ALL)
    setProblem(null)
    const outcome = await shareInOrder(fileIds, (fileId) => sharePhoto(api, fileId, orderId))
    if (outcome.stopped) setProblem(problemOf(outcome.error, t('window.failed')))
    setBusy(null)
    load()
  }

  const openPromise = async (lateId: string) => {
    const late = read?.late.find((row) => row.id === lateId)
    if (!late) return
    setPromise({ lateId, version: null, current: null, date: '', reason: promiseReasonFor(late.reason), busy: true, problem: null })
    try {
      const order = await getOrder(api, orderId)
      setPromise((now) => (now && now.lateId === lateId ? { ...now, version: order.version, current: order.promiseDate, date: proposedPromise(order.promiseDate, late.days), busy: false } : now))
    } catch (error) {
      setPromise((now) => (now ? { ...now, busy: false, problem: problemOf(error, t('promise.readFailed')) } : now))
    }
  }

  const savePromise = async () => {
    const now = promise
    if (!now || now.busy || now.date === '' || now.version === null) return
    setPromise({ ...now, busy: true, problem: null })
    try {
      await changePromise(api, orderId, { version: now.version, promiseDate: now.date, reasonCode: now.reason })
      await answerLate(api, now.lateId, 'CHANGED')
      setPromise(null)
      load()
    } catch (error) {
      setPromise({ ...now, busy: false, problem: problemOf(error, t('window.failed')) })
    }
  }

  return (
    <>
      <FromTheFloorView
        model={{ state, read, canAnswer: mayAnswerLate(permissions), busy, problem }}
        actions={{
          onShare: (fileId) => void run(fileId, () => sharePhoto(api, fileId, orderId)),
          onShareAll: (fileIds) => void shareAll(fileIds),
          // owr-s5-29 step 4: Keep inside is stored by the server (no page memory: a reload shows it as kept).
          onKeep: (fileId) => void run(fileId, () => keepPhoto(api, fileId, orderId)),
          onHolds: (lateId) => void run(lateId, () => answerLate(api, lateId, 'KEPT')),
          onChange: (lateId) => void openPromise(lateId),
          onRetry: () => {
            setState('loading')
            load()
          },
        }}
      />
      {promise ? (
        <PromiseWindow
          model={promise}
          onDate={(date) => setPromise((now) => (now ? { ...now, date } : now))}
          onReason={(reason: PromiseReasonCode) => setPromise((now) => (now ? { ...now, reason } : now))}
          onSave={() => void savePromise()}
          onClose={() => (promise.busy ? undefined : setPromise(null))}
        />
      ) : null}
    </>
  )
}
