'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { sendBoxAct } from '../../../lib/box-receipt/api'
import { useUndo } from '../../../lib/undo/use-undo'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { fetchAddresses, type DeliveryAddress } from '../account/api'
import { fetchBook, refusalOf as bookRefusalOf, type BookCustomer } from '../book/api'
import { usePortalFrame, usePortalLive } from '../../shell/frame'
import { announceLabel, askToStop, labelDone, takeBack, undoPackage, type Pack } from './api'
import { packName, refusalSaid, shareText, undoable, type Track } from './model'
import type { PackageWords } from './words'

/** What the pages of Packages share: a read that follows the news, the places the customer knows, and every act with its message and its Undo. */

export type Read<Value> = { readonly state: 'loading' | 'failed'; readonly value: Value | null } | { readonly state: 'ready'; readonly value: Value }

/**
 * Reads now, and again when something of this customer moved, when the connection came back and when the page is looked at again (an act the
 * factory takes back at once sends no news of its own). A read again that fails keeps what was read.
 */
export function useRead<Value>(read: ((signal: AbortSignal) => Promise<Value>) | null): { readonly read: Read<Value>; readonly reload: () => void; readonly put: (value: Value) => void } {
  const [value, setValue] = useState<Read<Value>>({ state: 'loading', value: null })
  const running = useRef<AbortController | null>(null)
  const reload = useCallback(() => {
    if (!read) return
    running.current?.abort()
    const control = new AbortController()
    running.current = control
    read(control.signal).then(
      (next) => (control.signal.aborted ? undefined : setValue({ state: 'ready', value: next })),
      () => (control.signal.aborted ? undefined : setValue((current) => (current.value === null ? { state: 'failed', value: null } : current))),
    )
  }, [read])
  useEffect(() => {
    setValue({ state: 'loading', value: null })
    reload()
    return () => running.current?.abort()
  }, [reload])
  usePortalLive({ onChange: (change) => (TOUCHES.has(change.type) ? reload() : undefined), onReconnect: reload })
  useEffect(() => {
    const seen = () => (document.visibilityState === 'visible' ? reload() : undefined)
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [reload])
  const put = useCallback((next: Value) => setValue({ state: 'ready', value: next }), [])
  return { read: value, reload, put }
}
const TOUCHES: ReadonlySet<string> = new Set(['package.moved', 'partner_notification.created', 'shipment.status_changed', 'shipment.tracking_recorded', 'sales_order.status_changed'])

const NOBODY: { readonly customers: readonly BookCustomer[]; readonly own: readonly DeliveryAddress[]; /** The agreement on personal data waits for a yes: the brand's customers are not read before it. */ readonly bookShut: boolean } = { customers: [], own: [], bookShut: false }
/** The brand's own customers and its own addresses, for "To"; what this person may not read is simply not there. */
export function useKnown(api: ApiClient, permissions: readonly string[]) {
  const [known, setKnown] = useState(NOBODY)
  const readsBook = permissions.includes('portal.brandCustomers.view')
  const readsOwn = permissions.includes('portal.addresses.view')
  useEffect(() => {
    const control = new AbortController()
    const quiet = () => undefined
    if (readsBook) fetchBook(api, false, control.signal).then((book) => setKnown((now) => ({ ...now, customers: book.customers, bookShut: false })), (error) => (bookRefusalOf(error) === 'BOOK_NOT_ACCEPTED' ? setKnown((now) => ({ ...now, bookShut: true })) : undefined))
    if (readsOwn) fetchAddresses(api, control.signal).then((read) => setKnown((now) => ({ ...now, own: read.hidden ? [] : read.addresses })), quiet)
    return () => control.abort()
  }, [api, readsBook, readsOwn])
  return known
}

export interface PackageActs {
  readonly busy: string | null
  readonly onTakeBack: (pack: Pack) => void
  readonly onStop: (pack: Pack) => void
  readonly onCopy: (track: Track) => void
  readonly onReceived: (shipmentId: string, parcelId: string) => void
  /** Says an act went, with its Undo when the server still takes it back. */
  readonly said: (pack: Pack, message: string) => void
  readonly failed: (error: unknown) => void
}

/** `after`: the page reads again, or takes the package an act answered. */
export function usePackageActs(words: PackageWords, after: (pack: Pack | null) => void): PackageActs {
  const { api } = usePortalFrame()
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { t, locale } = words
  const [busy, setBusy] = useState<string | null>(null)
  const afterRef = useRef(after)
  afterRef.current = after

  const failed = useCallback((error: unknown) => void toast(refusalSaid(error, locale) ?? t('error.send'), 'danger'), [toast, t, locale])
  const said = useCallback(
    (pack: Pack, message: string) => {
      const stepId = undoable(pack)
      if (!stepId) return void toast(message, 'success')
      doneWithUndo({
        message,
        undo: async (key) => {
          afterRef.current(await undoPackage(api, pack.id, stepId, key))
        },
        refusal: (error) => refusalSaid(error, locale),
        onAnswer: () => afterRef.current(null),
      })
    },
    [api, doneWithUndo, toast, locale],
  )
  const run = useCallback(
    async (id: string, work: () => Promise<Pack | null>, message: (pack: Pack | null) => string) => {
      setBusy(id)
      try {
        const pack = await work()
        afterRef.current(pack)
        if (pack) said(pack, message(pack))
        else toast(message(null), 'success')
      } catch (error) {
        failed(error)
        afterRef.current(null)
      } finally {
        setBusy(null)
      }
    },
    [said, toast, failed],
  )
  return useMemo<PackageActs>(
    () => ({
      busy,
      onTakeBack: (pack) => void run(pack.id, () => takeBack(api, pack.id, pack.version), () => t('done.takenBack', { name: packName(t, pack.seq) })),
      onStop: (pack) => void run(pack.id, () => askToStop(api, pack.id, null), () => t('done.stop')),
      onCopy: (track) => {
        void navigator.clipboard.writeText(track.url ?? track.number).then(
          () => toast(t('done.copied'), 'success'),
          () => toast(shareText(t('list.track'), track), 'info'),
        )
      },
      onReceived: (shipmentId, parcelId) =>
        void run(
          parcelId,
          async () => {
            await sendBoxAct(api, 'portal', shipmentId, { kind: 'receive', parcelId }, newIdempotencyKey())
            return null
          },
          () => t('done.received'),
        ),
      said,
      failed,
    }),
    [api, busy, run, said, failed, toast, t],
  )
}

/** The customer's own label: announced, its bytes sent to the store, then named on the package. */
export async function sendLabel(api: ApiClient, packageId: string, file: File): Promise<Pack> {
  const bytes = await file.arrayBuffer()
  const { file: made, upload } = await announceLabel(api, packageId, { originalName: file.name, contentType: file.type || 'application/pdf', sizeBytes: file.size, sha256: await sha256Hex(bytes) })
  if (upload) await putToStore(upload, new Blob([bytes], { type: file.type || 'application/pdf' }))
  return labelDone(api, packageId, made.id)
}
