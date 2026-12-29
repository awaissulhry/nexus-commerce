'use client'

/**
 * The Listings page's bulk bar (step 6 of docs/listings/LISTINGS-LIVE-LAYER-PLAN-2026-10-25.md): while rows are ticked
 * the toolbar says what is selected and which listings an action reaches, and offers
 *
 *   Publish…               the Publish window (its own review and gates) on the selected products, starting on the
 *                          destinations in scope
 *   Set price…             `SetPriceWindow.tsx`: says what the typed price does while it is typed, then `POST
 *                          /api/listings/bulk-action` `set-price` — a store or market page, one currency; each price waits
 *                          30 s in the price queue, and Undo gives every listing back what it had
 *   Follow master          `follow-master` — its confirm names the listings that a running sale holds; Undo gives the own
 *                          prices and quantities back
 *   ⋯ Stop following master  `unfollow-master`, with the 30-second Undo the legacy page has (`../bulk-undo.ts`)
 *   ⋯ Translate selected…  the Translate window on these products, in the Language filter's language (Nexus only)
 *
 * The decisions and words are `listingsBulk.ts`'s. The reach is the API's (`POST …/readiness/listing-ids`), asked
 * whenever the selection or the scope changes and again on the click, so the confirm counts what is really sent. Each
 * listing is its own unit: when some stay as they were, a window names them, with "Try again" and one Undo for all that is
 * done (`BulkResultWindow.tsx`). The
 * API's own refusal (403 permission, 409, a limit) is shown as it is. No bulk Resync and no "Refresh from channel"
 * (see the plan). The same Publish window serves the row menu (`publish`).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Languages, Link2, MoreHorizontal, Send, Tag, Unlink } from 'lucide-react'
import type { ReadinessDestination } from '@nexus/shared/listing-readiness'

import { usePermission } from '@/lib/auth/AuthProvider'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { Button } from '@/design-system/primitives'
import { Menu, useActionConfirm, useToast, type MenuItemDef } from '@/design-system/components'
import { GridSelectionActions, SelectionLabel, SelectionNote } from '@/design-system/grid'
import { languageLabel } from '@/app/products/[id]/edit/_studio/scopes'
import { TranslateDialog } from '@/app/products/next/TranslateDialog'
import { UndoMessage } from '@/app/products/next/UndoMessage'
import { ProductsPublishDialog } from '@/app/products/_publication/dialog/ProductsPublishDialog'

import type { PriceCheck } from '@/app/pricing/_lib/answers'

import { bulkUndoBody } from '../bulk-undo'
import { listingCall, listingCommand } from './listingCall'
import { errorText, refusalText } from './listingDialogModel'
import { SetPriceWindow } from './SetPriceWindow'
import { BulkResultWindow } from './BulkResultWindow'
import { againIds, backWords, doneWords, pressResult, type PressResult } from './bulkResult'
import {
  BULK_REACH_MAX,
  BUSY_REASON,
  PUBLISH_PERMISSION_REASON,
  TRANSLATE_PERMISSION_REASON,
  followHeld,
  followMasterConfirm,
  jobFinished,
  jobNotes,
  jobProgress,
  jobStillRunning,
  placeWords,
  priceDestinations,
  publishHeld,
  publishKeys,
  reachBody,
  reachCurrency,
  reachWords,
  selectionKey,
  setPriceHeld,
  translateSelectedScope,
  undoProblem,
  type BulkJob,
  type BulkPriceAction,
  type BulkSelection,
  type ListingReach,
  type ReachState,
} from './listingsBulk'
import { plural } from './marketChips'
import type { ReadinessLock } from './readinessScope'
import styles from './readiness.module.css'

const REACH_DEBOUNCE_MS = 250
const POLL_MS = 600
const WATCH_MS = 60_000
const UNDO_MS = 30_000
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The API's answer, as the bar reads it: a 403 with its permission named, otherwise its own sentence. */
const refusal = (answer: { status: number; json: unknown }) => refusalText(answer.status, answer.json) ?? errorText(answer.status, answer.json)

async function readReach(body: ReturnType<typeof reachBody>, signal?: AbortSignal): Promise<ReachState> {
  try {
    const answer = await listingCall<ListingReach>('catalog-transfer/readiness/listing-ids', { method: 'POST', body, signal })
    return answer.ok ? { kind: 'counted', reach: answer.json } : { kind: 'failed', error: refusal(answer) }
  } catch (error) {
    return { kind: 'failed', error: message(error) }
  }
}

/** The listings that a running sale of Nexus holds: Follow master leaves them as they are. No answer = nobody is named here, and the server still leaves them. */
async function heldBySale(listingIds: readonly string[]): Promise<PriceCheck[]> {
  const answer = await listingCall<{ lines?: PriceCheck[] }>('pricing/prices/check', { body: { lines: listingIds.map((listingId) => ({ listingId, priceCents: null })) } }).catch(() => null)
  return answer?.ok && Array.isArray(answer.json.lines) ? answer.json.lines.filter((l) => l.no === 'SALE') : []
}

export interface ListingsBulkInput {
  selection: BulkSelection
  /** The destinations an action reaches (`destinationsInScope`). */
  scope: readonly ReadinessDestination[]
  lock: ReadinessLock | null
  /** The Language filter: what Translate selected writes. */
  language: string
  /** What narrows the page beyond its Filters (step 4's column filters, step 7's problem chip): Translate selected waits. */
  narrowed?: { columnFilters: number; problem: boolean }
  /** Untick every row: Clear, and after a bulk change ran. */
  clear: () => void
}

export interface ListingsBulk {
  /** The toolbar's count while rows are ticked: "12 products selected · reaches 214 listings on Amazon DE". */
  count: ReactNode
  /** The toolbar's actions while rows are ticked (they replace the search box). */
  actions: ReactNode
  /** The windows the bar opens. */
  dialogs: ReactNode
  /** The Publish window on these products, starting on these destinations (the row menu uses it too). */
  publish: (productIds: string[], families: number, keys: readonly string[]) => void
}

export function useListingsBulk({ selection, scope, lock, language, narrowed, clear }: ListingsBulkInput): ListingsBulk {
  const { toast } = useToast()
  const confirm = useActionConfirm()
  // The route of the price actions asks for `listings.publish`, the price itself for `products.price.edit`.
  const canEditPrice = [usePermission('products.price.edit'), usePermission('listings.publish')].every(Boolean)
  const noPublish = usePermission('products.publish') ? null : PUBLISH_PERMISSION_REASON
  const noTranslate = usePermission('ai.run') ? null : TRANSLATE_PERMISSION_REASON
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  // ── The reach: asked when the selection or the scope changes, and when listings come or go ──
  const stores = useMemo(() => priceDestinations(scope), [scope])
  const latest = useRef({ selection, stores })
  latest.current = { selection, stores }
  const requestKey = selection.count > 0 ? `${selectionKey(selection)}\u0001${stores.map((d) => d.key).join('\n')}` : ''
  const [listingsMoved, setListingsMoved] = useState(0)
  useInvalidationChannel(['listing.created', 'listing.deleted'], () => setListingsMoved((n) => n + 1))
  const [reach, setReach] = useState<{ key: string; state: ReachState } | null>(null)
  useEffect(() => {
    if (!requestKey) { setReach(null); return }
    const { selection: chosen, stores: here } = latest.current
    if (chosen.count > BULK_REACH_MAX) {
      setReach({ key: requestKey, state: { kind: 'failed', error: `select ${BULK_REACH_MAX.toLocaleString('en')} or fewer products` } })
      return
    }
    setReach((r) => (r?.key === requestKey && r.state.kind === 'counted' ? r : { key: requestKey, state: { kind: 'counting' } }))
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void readReach(reachBody(chosen, here), controller.signal).then((state) => {
        if (!controller.signal.aborted) setReach({ key: requestKey, state })
      })
    }, REACH_DEBOUNCE_MS)
    return () => { clearTimeout(timer); controller.abort() }
  }, [requestKey, listingsMoved])
  const state: ReachState | null = reach && reach.key === requestKey ? reach.state : requestKey ? { kind: 'counting' } : null

  // ── A running bulk change ──
  const [busy, setBusy] = useState<{ action: BulkPriceAction; job: BulkJob | null } | null>(null)
  const busyRef = useRef(false)

  /** Watch a job until it finishes, or for a minute. */
  const watch = useCallback(async (action: BulkPriceAction, jobId: string, onBar = true): Promise<BulkJob | null> => {
    const start = Date.now()
    let last: BulkJob | null = null
    while (alive.current && Date.now() - start < WATCH_MS) {
      await wait(POLL_MS)
      const answer = await listingCall<BulkJob>(`listings/bulk-action/${encodeURIComponent(jobId)}`).catch(() => null)
      if (!answer?.ok) break
      last = answer.json
      if (onBar && alive.current) setBusy({ action, job: last })
      if (jobFinished(last)) break
    }
    return last
  }, [])

  /** The Undo of one press: only what its jobs changed, each price or follow flag back to what it was. */
  const undo = useCallback(async ({ action, jobs }: PressResult): Promise<ReturnType<typeof undoProblem>> => {
    const said: string[] = []
    for (const { jobId, changed } of jobs) {
      const answer = await listingCommand<{ jobId?: string }>('listings/bulk-action', bulkUndoBody(jobId, changed)).catch((e: unknown) => ({ ok: false, status: 0, json: { error: message(e) } }))
      // A job goes back once: the second press of a press with two jobs finds the first one back already.
      if (!answer.ok && answer.status === 409 && jobs.length > 1) { said.push(refusal(answer)); continue }
      if (!answer.ok) return refusal(answer)
      const backId = (answer.json as { jobId?: unknown }).jobId
      const problem = undoProblem(typeof backId === 'string' ? await watch(action, backId, false) : null)
      emitInvalidation({ type: 'listing.updated', meta: { action: 'undo', count: changed.length, listingIds: changed, source: 'listings-bulk-undo' } })
      emitInvalidation({ type: 'bulk-job.completed', meta: { action: 'undo', listingIds: changed } })
      if (typeof problem === 'string') return problem
      if (problem) said.push(problem.said)
    }
    return said.length ? { said: said.join(' ') } : null
  }, [watch])

  const [pricing, setPricing] = useState(false)
  const [result, setResult] = useState<PressResult | null>(null)
  /** One job on exactly these listings, and what it did. Answers why it did not start; null = it ran (or still runs). */
  const send = useCallback(async (action: BulkPriceAction, listingIds: readonly string[], payload?: { price: number }, before?: PressResult): Promise<string | null> => {
    setBusy({ action, job: null })
    const sent = await listingCommand<{ jobId?: string }>('listings/bulk-action', { action, listingIds, ...(payload ? { payload } : {}) })
      .catch((e: unknown) => ({ ok: false, status: 0, json: { error: message(e) } as unknown as { jobId?: string } }))
    if (!sent.ok || !sent.json.jobId) return refusal(sent)
    const jobId = sent.json.jobId
    const job = await watch(action, jobId)
    // Other open pages (and this grid) read the listings again.
    emitInvalidation({ type: 'listing.updated', meta: { action, count: listingIds.length, listingIds: [...listingIds], source: 'listings-bulk' } })
    emitInvalidation({ type: 'bulk-job.completed', meta: { action, listingIds: [...listingIds] } })
    if (!alive.current) return null
    if (!job || !jobFinished(job)) { toast(jobStillRunning(action, job), 'info', { duration: 10_000 }); return null }
    const now = pressResult(action, jobId, job, payload, before)
    if (now.stayed.length) setResult(now)
    else {
      setResult(null)
      const words = doneWords(now)
      toast(
        now.jobs.length ? <span className={styles.toastLine}><UndoMessage words={words} done={backWords(now)} onUndo={() => undo(now)} /></span> : words,
        jobNotes(job).length ? 'warning' : 'success',
        now.jobs.length ? { duration: UNDO_MS } : undefined,
      )
    }
    clear()
    return null
  }, [toast, watch, undo, clear])

  /** One at a time. */
  const alone = useCallback(async (work: () => Promise<string | null>): Promise<string | null> => {
    if (busyRef.current) return BUSY_REASON
    busyRef.current = true
    try { return await work() } finally {
      busyRef.current = false
      if (alive.current) setBusy(null)
    }
  }, [])

  /** Follow master and Stop following master: the reach read again, its hold, its confirm, then the job. */
  const run = useCallback(async (action: 'follow-master' | 'unfollow-master') => {
    const problem = await alone(async () => {
      const { selection: chosen, stores: here } = latest.current
      const fresh = await readReach(reachBody(chosen, here))
      const held = followHeld({ state: fresh, destinations: here, canEditPrice, busy: false })
      if (held || fresh.kind !== 'counted') return held ?? 'The listings could not be counted.'
      const { listingIds } = fresh.reach
      if (action === 'follow-master') {
        const inSale = await heldBySale(listingIds)
        if (inSale.length === listingIds.length) return `${inSale[0].sku} on ${inSale[0].where}${inSale.length > 1 ? ` and ${plural(inSale.length - 1, 'more listing')}` : ''}: ${inSale[0].words ?? 'A sale runs here. End the sale first.'}`
        if (!(await confirm.ask(followMasterConfirm(fresh.reach, placeWords(here), inSale)))) return null
      }
      return send(action, listingIds)
    })
    if (problem) toast(problem, 'warning', { duration: 10_000 })
  }, [alone, canEditPrice, confirm, send, toast])
  const setPrice = useCallback(async (price: number, listingIds: readonly string[]) => {
    const problem = await alone(() => send('set-price', listingIds, { price }))
    if (!problem) setPricing(false)
    return problem
  }, [alone, send])
  const again = useCallback(async (from: PressResult) => {
    const problem = await alone(() => send(from.action, againIds(from), from.payload, from))
    if (problem) toast(problem, 'danger', { duration: 10_000 })
  }, [alone, send, toast])

  // ── The windows ──
  const [publishing, setPublishing] = useState<{ ids: string[]; families: number; keys: readonly string[] } | null>(null)
  const publish = useCallback((productIds: string[], families: number, keys: readonly string[]) => setPublishing({ ids: productIds, families, keys }), [])
  const [translating, setTranslating] = useState<{ query: Record<string, string>; language: string } | null>(null)

  // ── What each control says ──
  const hold = { state, destinations: stores, canEditPrice, busy: busy !== null }
  const priceHeld = setPriceHeld({ ...hold, lock })
  const followReason = followHeld(hold)
  const publishReason = publishHeld(selection, busy !== null, noPublish)
  const translate = translateSelectedScope(state, language, narrowed)
  const translateReason = noTranslate ? noTranslate : busy ? 'Wait for the last bulk action to finish.' : translate.ok ? null : translate.reason
  const currency = reachCurrency(state)

  const note = busy ? jobProgress(busy.action, busy.job) : state ? reachWords(state, scope) : null
  const count = selection.count > 0 ? (
    <>
      <b>{selection.count.toLocaleString('en')}</b> {selection.count === 1 ? 'product' : 'products'} selected
      {note && <SelectionNote>{' · '}{note}</SelectionNote>}
    </>
  ) : null

  const more: MenuItemDef[] = [
    followReason
      ? { id: 'unfollow', label: 'Stop following master', icon: <Unlink size={13} />, disabled: true, description: followReason }
      : {
        id: 'unfollow', label: 'Stop following master', icon: <Unlink size={13} />,
        description: 'Each listing keeps the price and quantity it shows now as its own. Undo for 30 seconds after.',
        onSelect: () => void run('unfollow-master'),
      },
    translateReason || !translate.ok
      ? { id: 'translate', label: 'Translate selected…', icon: <Languages size={13} />, disabled: true, description: translateReason ?? 'Not available.' }
      : {
        id: 'translate', label: 'Translate selected…', icon: <Languages size={13} />,
        description: `Nexus only: the shared ${languageLabel(language)} text.`,
        onSelect: () => setTranslating({ query: translate.query, language }),
      },
  ]

  const actions = selection.count > 0 ? (
    <GridSelectionActions>
      <Button size="sm" variant="primary" heldReason={publishReason} title="Publish…"
        onClick={() => publish(selection.productIds, selection.families, publishKeys(scope))}>
        <Send size={13} /> <SelectionLabel>Publish…</SelectionLabel>
      </Button>
      <Button size="sm" heldReason={priceHeld} title="Set price…" onClick={() => setPricing(true)}>
        <Tag size={13} /> <SelectionLabel>Set price…</SelectionLabel>
      </Button>
      <Button size="sm" heldReason={followReason} title="Follow master" onClick={() => void run('follow-master')}>
        <Link2 size={13} /> <SelectionLabel>Follow master</SelectionLabel>
      </Button>
      <Menu
        label={<MoreHorizontal size={15} />}
        items={more}
        align="right"
        triggerProps={{ className: 'nds-btn sm', 'aria-label': 'More bulk actions' }}
      />
      <Button variant="link" size="sm" onClick={clear}>Clear</Button>
    </GridSelectionActions>
  ) : null

  const place = placeWords(stores)
  const dialogs = (
    <>
      {confirm.element}
      {pricing && state?.kind === 'counted' && (
        <SetPriceWindow
          listingIds={state.reach.listingIds}
          place={place}
          currency={currency}
          held={priceHeld}
          running={busy ? jobProgress(busy.action, busy.job) : null}
          onClose={() => setPricing(false)}
          onSet={setPrice}
        />
      )}
      {result && !pricing && (
        <BulkResultWindow
          result={result}
          busy={busy ? jobProgress(busy.action, busy.job) : null}
          onAgain={() => void again(result)}
          onUndo={() => undo(result)}
          onClose={() => setResult(null)}
        />
      )}
      {publishing && (
        <ProductsPublishDialog
          productIds={publishing.ids}
          familyCount={publishing.families}
          initialKeys={publishing.keys.length ? publishing.keys : undefined}
          exact={!!lock?.marketplace}
          onClose={() => setPublishing(null)}
        />
      )}
      {translating && (
        <TranslateDialog open onClose={() => setTranslating(null)} language={translating.language} scope={{ kind: 'readiness', query: translating.query }} />
      )}
    </>
  )

  return { count, actions, dialogs, publish }
}
