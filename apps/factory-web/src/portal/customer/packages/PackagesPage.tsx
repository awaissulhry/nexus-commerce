'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Package } from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Button } from '@nexus/ui/primitives'
import { Card, Tabs, useNarrow } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { Modal } from '../../../lib/i18n/ds-parts'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalBand, usePortalFrame, usePortalUnsaved } from '../../shell/frame'
import { closedHere } from '../../shell/model'
import { AccountClosedView } from '../account/view/AccountClosedView'
import { changePackage, fetchPackage, fetchPackages, fetchPieces, fetchPrice, sendPackage, type Pack, type PiecesRead, type Transport } from './api'
import { addressOf, askOf, customersByOrder, draftFrom, EMPTY, hrefOf, isHidden, knownPlaces, NS, orderName, packageHref, packagesOpen, packName, pickedOf, pickRow, pickShare, readsPackages, refusalSaid, sendHeld, sendsPackages, shownList, tickBox, type Draft, type ListAsk, type PageAddress, type Tab } from './model'
import { sendLabel, useKnown, usePackageActs, useRead } from './use-packages'
import { PackageForm } from './view/PackageForm'
import { PackageListView } from './view/PackageListView'
import { Failed, Pictures, Reading } from './view/parts'
import { PlaceWindow } from './view/PlaceWindow'
import { ReadyView } from './view/ReadyView'
import { usePackageWords } from './words'
import './packages.css'

/**
 * `/p/<party>/packages?tab=mine|arrived` — everything that travels to this customer. "Ready to send" is the page to send from: ticks on the
 * left, the package on the right (a phone: a bar with "Next", then a sheet). `?order=` shows one order's pieces, `?change=` fills the form in
 * from a package that is changed, `?again=` from one that is sent once more. Only where the company switched packages on.
 */
export function PackagesRoute() {
  return (
    <WithMessages namespaces={[NS, 'portal', 'portal-account', 'ds-words']}>
      <Suspense fallback={null}>
        <Gate />
      </Suspense>
    </WithMessages>
  )
}

function Gate() {
  const frame = usePortalFrame()
  return readsPackages(frame) ? <PackagesPage /> : <PackagesClosed />
}

export function PackagesClosed() {
  const { t } = usePackageWords()
  const frame = usePortalFrame()
  usePortalBand({ title: t('title') })
  // Not opened by the factory: the customer's own Admin can not help, so nobody is sent to them.
  const open = packagesOpen(frame)
  return <AccountClosedView model={{ homeHref: frame.prefix, admins: open ? closedHere(frame).admins : [], title: t(open ? 'closed' : 'notOpen') }} />
}

function PackagesPage() {
  const words = usePackageWords()
  const { t } = words
  const { prefix, me } = usePortalFrame()
  const router = useRouter()
  const params = useSearchParams()
  const address = useMemo(() => addressOf(params), [params])
  const [counts, setCounts] = useState<{ readonly ready: number; readonly mine: number } | null>(null)
  usePortalBand({
    title: t('title'),
    actions: address.tab === 'ready' || !sendsPackages(me) ? [] : [{ id: 'send', label: t('band.send'), variant: 'primary', href: hrefOf(prefix), icon: <Package size={16} aria-hidden /> }],
  })
  const tabs = (['ready', 'mine', 'arrived'] as const).map((tab: Tab) => ({ id: tab, label: t(`tab.${tab}`), href: hrefOf(prefix, { tab }), ...(counts && tab !== 'arrived' ? { count: counts[tab] } : {}) }))
  return (
    <div className="fw-ppk-page">
      <Tabs tabs={tabs} active={address.tab} linkAs={Link} ariaLabel={t('tab.label')} />
      {address.tab === 'ready' ? <ReadyTab key={`${address.change ?? ''}|${address.again ?? ''}`} address={address} onCounts={setCounts} onSent={() => router.push(hrefOf(prefix, { tab: 'mine' }))} /> : <ListTab key={address.tab} tab={address.tab} onCounts={setCounts} />}
    </div>
  )
}

type OnCounts = (counts: { readonly ready: number; readonly mine: number }) => void

function ListTab({ tab, onCounts }: { readonly tab: 'mine' | 'arrived'; readonly onCounts: OnCounts }) {
  const words = usePackageWords()
  const { api, prefix } = usePortalFrame()
  const router = useRouter()
  const { read, reload } = useRead(useCallback((signal: AbortSignal) => fetchPackages(api, tab, signal), [api, tab]))
  const acts = usePackageActs(words, reload)
  useEffect(() => (read.value ? onCounts(read.value.counts) : undefined), [read.value, onCounts])
  if (read.state === 'failed') return <Failed t={words.t} onRetry={reload} />
  if (read.value === null) return <Reading />
  return <PackageListView words={words} prefix={prefix} tab={tab} read={read.value} busy={acts.busy} onTakeBack={acts.onTakeBack} onStop={acts.onStop} onCopy={acts.onCopy} onAgain={(pack) => router.push(hrefOf(prefix, { again: pack.id }))} />
}

/** The pieces, and the package the form is filled in from (none for a new one). */
interface Start {
  readonly pieces: PiecesRead
  readonly from: Pack | null
}

function ReadyTab({ address, onCounts, onSent }: { readonly address: PageAddress; readonly onCounts: OnCounts; readonly onSent: () => void }) {
  const words = usePackageWords()
  const { t } = words
  const { api, me, access, prefix } = usePortalFrame()
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const narrow = useNarrow()
  const source = address.change ?? address.again
  const { read, reload } = useRead<Start>(
    useCallback(
      async (signal: AbortSignal) => {
        const pieces = await fetchPieces(api, address.change, signal)
        return { pieces, from: source ? await fetchPackage(api, source, signal) : null }
      },
      [api, address.change, source],
    ),
  )
  const pieces = read.value?.pieces ?? null
  const from = read.value?.from ?? null
  const acts = usePackageActs(words, reload)
  const known = useKnown(api, me.permissions)

  // ── the list ──
  const [ask, setAsk] = useState<ListAsk>({ query: '', filter: 'ALL', order: address.order })
  const byOrder = useMemo(() => customersByOrder(known.customers), [known.customers])
  const nameOf = useCallback((orderId: string) => byOrder.get(orderId)?.name ?? null, [byOrder])
  const list = useMemo(() => shownList(pieces ?? { rows: [], boxes: [] }, ask, nameOf), [pieces, ask, nameOf])
  const onlyOrder = ask.order ? (pieces?.rows.map((row) => row.piece.order).find((order) => order.id === ask.order) ?? null) : null

  // ── the package ──
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [label, setLabel] = useState<File | null>(null)
  const [touched, setTouched] = useState(false)
  const filled = useRef(false)
  useEffect(() => {
    // The form is filled in once: from the package it starts from, else with the courier of last time; and one order's ready pieces ticked.
    if (filled.current || !pieces || (source && !from)) return
    filled.current = true
    if (from) return setDraft(draftFrom(from, pieces))
    const { last } = pieces
    const courier = last && (last.courier.kind !== 'COURIER' || pieces.couriers.includes(last.courier.name ?? '')) ? last.courier : EMPTY.courier
    const start: Draft = { ...EMPTY, courier: courier.kind === 'FACTORY_PICKS' ? EMPTY.courier : courier }
    setDraft(address.order ? pieces.rows.filter((row) => row.state === 'READY' && row.piece.order.id === address.order).reduce((next, row) => pickRow(next, row, row.quantity), start) : start)
  }, [pieces, from, source, address.order])
  const change = (next: Draft) => {
    setTouched(true)
    setDraft(next)
  }
  const picked = useMemo(() => pickedOf(draft, pieces), [draft, pieces])
  const places = useMemo(
    () => knownPlaces({ orders: picked.orders, byOrder, customers: known.customers, last: pieces?.last?.to ?? null, own: known.own, partyName: me.party.name }),
    [picked.orders, byOrder, known, pieces, me.party.name],
  )
  const to = draft.to ?? (from?.to && isHidden(from.to) ? null : (places.find((place) => place.from !== 'CUSTOMER')?.to ?? null))

  // ── the price, before it is sent ──
  const lineIds = useMemo(
    () => [...new Set([...picked.rows.map(({ row }) => row.salesOrderLineId), ...picked.boxes.flatMap((box) => box.shares.map((share) => share.salesOrderLineId)), ...picked.some.map(({ share }) => share.salesOrderLineId)])].sort().join(','),
    [picked],
  )
  const [transport, setTransport] = useState<Transport | null>(null)
  const maySend = pieces?.maySend ?? false
  useEffect(() => {
    if (!maySend || picked.pieces === 0) return setTransport(null)
    let gone = false
    setTransport(null)
    const timer = setTimeout(() => {
      fetchPrice(api, lineIds === '' ? [] : lineIds.split(','), draft.courier.kind).then(
        (value) => (gone ? undefined : setTransport(value)),
        () => undefined, // the server says the price again when it is sent
      )
    }, 250)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [api, maySend, lineIds, draft.courier.kind, picked.pieces === 0])

  useEffect(() => {
    if (!pieces) return
    fetchPackages(api, 'mine').then((mine) => onCounts(mine.counts), () => undefined)
  }, [api, pieces, onCounts])

  // ── sending ──
  const [open, setOpen] = useState<'form' | 'place' | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const key = useRef<string | null>(null)
  useEffect(() => void (key.current = null), [draft])
  // Ticks are quickly made again; a written word is not: only then leaving asks first.
  usePortalUnsaved('packages', { dirty: touched && !busy && draft.word.trim() !== '', what: t('form.unsaved') })
  const held = sendHeld({ preview: me.preview, maySend, offline: false, busy, picked, to, draft })
  const admins = (access?.admins ?? []).map((admin) => admin.displayName)
  const heldWords = held === null ? null : held === 'right' ? (admins.length > 0 ? t('held.right', { admins: admins.join(', ') }) : t('held.rightNobody')) : t(`held.${held}`)
  const send = async () => {
    if (held !== null) return
    setBusy(true)
    setProblem(null)
    key.current ??= newIdempotencyKey()
    try {
      const body = askOf(draft, picked, to, transport?.payer === 'CUSTOMER' ? transport.price : transport?.price === undefined ? undefined : null)
      let pack = address.change && from ? await changePackage(api, address.change, from.version, body, key.current) : await sendPackage(api, body, key.current)
      const name = packName(t, pack.seq)
      let message = t(address.change ? 'done.changed' : 'done.sent', { name })
      if (label && draft.courier.kind === 'OWN_LABEL') {
        const sent = pack
        pack = await sendLabel(api, pack.id, label).catch((error: unknown) => {
          message = [t('done.labelFailed', { name }), refusalSaid(error, words.locale)].filter(Boolean).join(' ')
          return sent
        })
      }
      setTouched(false)
      setOpen(null)
      key.current = null
      acts.said(pack, message)
      if (address.change) router.push(packageHref(prefix, pack.id))
      else onSent()
    } catch (error) {
      setProblem(refusalSaid(error, words.locale) ?? t('error.send'))
      reload()
    } finally {
      setBusy(false)
    }
  }

  if (read.state === 'failed') return <Failed t={t} onRetry={reload} />
  if (!pieces) return <Reading />
  const title = address.change && from ? t('form.changeTitle', { name: packName(t, from.seq) }) : t('form.title')
  const without = (picks: Readonly<Record<string, number>>, id: string) => Object.fromEntries(Object.entries(picks).filter(([entry]) => entry !== id))
  const takeOut = (id: string) => change(draft.boxes.includes(id) ? tickBox(draft, id, false) : { ...draft, picks: without(draft.picks, id), some: without(draft.some, id) })
  const form = (
    <PackageForm
      words={words}
      picked={picked}
      draft={draft}
      to={to}
      seesAddress={pieces.seesAddress}
      couriers={pieces.couriers}
      transport={transport}
      label={label}
      held={heldWords}
      busy={busy}
      sendWords={t(address.change ? 'band.sendChange' : 'form.send')}
      problem={problem}
      onDraft={change}
      onTakeOut={takeOut}
      onPlace={() => setOpen('place')}
      onLabel={setLabel}
      onSend={() => void send()}
    />
  )
  return (
    <div className={maySend ? 'fw-ppk-cols is-send' : 'fw-ppk-cols is-alone'}>
      <ReadyView
        words={words}
        prefix={prefix}
        list={list}
        ask={ask}
        draft={draft}
        orderWords={onlyOrder ? t('ready.onlyOrder', { order: orderName(t, onlyOrder) }) : null}
        nameOf={nameOf}
        mayPick={maySend && !me.preview}
        onAsk={(next) => {
          if (next.order === null && address.order) router.replace(pathname, { scroll: false })
          setAsk((current) => ({ ...current, ...next }))
        }}
        onPick={(row, quantity) => change(pickRow(draft, row, quantity))}
        onBox={(box, on) => change(tickBox(draft, box.shipmentId, on))}
        onShare={(box, share, quantity) => change(pickShare(draft, box, share, quantity))}
      />
      {narrow ? (
        <>
          {picked.pieces > 0 ? (
            <div className="fw-ppk-next">
              <span>
                <strong>{t('pieces', { count: picked.pieces })}</strong>
                {to && draft.courier.kind !== 'COLLECTS' ? <span>{t('home.to', { place: to.name })}</span> : null}
              </span>
              <Button variant="primary" size="lg" onClick={() => setOpen('form')}>
                {t('form.next')}
              </Button>
            </div>
          ) : null}
          {open === 'form' ? (
            <Modal open onClose={() => setOpen(null)} size="detail" title={`${title} · ${t('pieces', { count: picked.pieces })}`}>
              {/* One kind of piece stands with its picture in the list right below. */}
              {picked.rows.length + picked.some.length > 1 ? <Pictures shares={[...picked.rows.map(({ row, quantity }) => ({ piece: row.piece, quantity })), ...picked.some.map(({ share, quantity }) => ({ piece: share.piece, quantity }))]} /> : null}
              {form}
            </Modal>
          ) : null}
        </>
      ) : maySend ? (
        <Card padded className="fw-ppk-side-card" header={title} headerAction={picked.pieces > 0 ? <span className="fw-ppk-count">{t('pieces', { count: picked.pieces })}</span> : undefined}>
          {form}
        </Card>
      ) : null}
      {open === 'place' ? (
        <PlaceWindow
          words={words}
          places={places}
          now={to}
          bookHref={known.bookShut ? `${prefix}/customers` : null}
          onClose={() => setOpen(narrow ? 'form' : null)}
          onPick={(next) => {
            change({ ...draft, to: next })
            setOpen(narrow ? 'form' : null)
          }}
        />
      ) : null}
    </div>
  )
}
