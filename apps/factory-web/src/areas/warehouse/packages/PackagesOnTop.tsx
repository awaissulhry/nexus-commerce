'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, useToast } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { orWithout } from '../../../lib/api/unread'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { getParty, type Party } from '../../parties/_shared/api'
import { useLive } from '../../sales/orders/hooks'
import { useOfficeSessionIfAny } from '../../sales/orders/record/shipments/legs/use-legs'
import {
  answerStop,
  fetchFull,
  fetchPieces,
  fetchRules,
  fetchToDo,
  keepAgreed,
  makePackage,
  openAgain,
  sayNo,
  saveRules,
  sayYes,
  sendChange,
  takeBack,
  undoAnswer,
  type ChangeInput,
  type OfficeFull,
  type OfficeLine,
  type OfficePackage,
  type OfficePieces,
  type PackageRules,
} from './api'
import { addPiece, allPacked, benchLines, inOrder, isLate, kindOf, linesOf, NEW_DRAFT, newPackageOf, NS, offer, packName, payerOf, pickFirst, refusalOf, SAID_REFUSALS, undoable, type Choices, type NewDraft } from './model'
import { NewPackageWindow, type Customer, type Known } from './view/NewPackageWindow'
import { PackageCard, type CardActions } from './view/PackageCard'
import { PackagesOff } from './view/PackagesOff'
import { ChangeWindow, NoWindow, OtherPieceWindow, TakeBackWindow } from './view/windows'
import type { PayerChoice } from '@nexus/factory-domain/shipping-packages/rules'
import { SendPieces } from '../send-pieces/SendPieces'
import { useOfficeWords } from './words'
import './packages.css'

/**
 * Packages customers ask for, on top of the page that sends: the cards that wait for an answer, then those with a yes that are to be packed.
 * One press answers; the message carries Undo, and the customer hears nothing before that. Nothing waits: only "New package…" is there.
 *
 * It is its own part, so another page shows it with one line. `customers`: who has pieces to send (for "New package…"); `onPackages` hears
 * what is asked, so the page can say on its rows that pieces are promised; `onMoved`: a shipment was made or cancelled, read yours again.
 * `?package=<id>` (a notice) shows that package first, also when it is over. `order`: on an order's page, only packages with a piece of it,
 * and nothing at all while there is none. Off for the company's customers: one line says so, with its switch (never on an order's page).
 */
export interface PackagesOnTopProps {
  readonly customers: readonly Customer[]
  readonly onPackages?: (packs: readonly OfficePackage[]) => void
  readonly onMoved?: () => void
  readonly order?: { readonly id: string; readonly companyId: string }
  /** "Pack…" opens the page's window; without it the card links to the shipment. */
  readonly onPack?: (shipmentId: string, name: string) => void
  /** The shipments that are on hold, by id: the card says so. */
  readonly onHold?: ReadonlySet<string>
}
export function PackagesOnTop(props: PackagesOnTopProps) {
  return (
    <WithMessages namespaces={[NS]}>
      <Container {...props} />
    </WithMessages>
  )
}

/** The same on an order's page; drawn without the office's session (the render tests): nothing is read. */
export function OrderPackages({ order, onHold, onMoved }: { readonly order: { readonly id: string; readonly companyId: string } } & Pick<PackagesOnTopProps, 'onHold' | 'onMoved'>) {
  return useOfficeSessionIfAny() ? <PackagesOnTop customers={NO_CUSTOMERS} order={order} {...(onHold ? { onHold } : {})} {...(onMoved ? { onMoved } : {})} /> : null
}
const NO_CUSTOMERS: readonly Customer[] = []

type Todo = { readonly state: 'reading' | 'failed' } | { readonly state: 'ready'; readonly answer: readonly OfficePackage[]; readonly pack: readonly OfficePackage[] }
type Window = { readonly kind: 'change' | 'no' | 'back'; readonly id: string } | { readonly kind: 'new' }
const LIVE = new Set(['shipment.part_sent', 'shipment.part_taken_back', 'package.moved', 'package.reminded', 'shipment.status_changed', 'shipment.packing_changed', 'shipment.packer_changed'])

function Container({ customers, onPackages, onMoved, order, onPack, onHold }: PackagesOnTopProps) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const words = useOfficeWords()
  const { t, locale } = words
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const wanted = useSearchParams()?.get('package') ?? null
  const companyId = order?.companyId ?? session.company?.id ?? null
  const orderId = order?.id
  const prefix = session.company ? companyPrefix(session.company.code) : ''
  const sees = session.permissions.includes('shipping.view')
  const mayAnswer = session.permissions.includes('shipping.plan') || session.permissions.includes('shipping.manage')
  const mayPack = session.permissions.includes('shipping.manage') || session.permissions.includes('shipping.pack')

  const [todo, setTodo] = useState<Todo>({ state: 'reading' })
  const [asked, setAsked] = useState<OfficePackage | null>(null)
  const [choices, setChoices] = useState<Readonly<Record<string, Choices>>>({})
  const [payers, setPayers] = useState<Readonly<Record<string, PayerChoice>>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<Window | null>(null)
  const [sending, setSending] = useState<{ readonly shipmentId: string; readonly packageId: string } | null>(null)
  const [other, setOther] = useState<{ readonly id: string; readonly line: OfficeLine } | null>(null)
  const [full, setFull] = useState<{ readonly id: string; readonly value: OfficeFull | null; readonly failed: boolean } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  /** The words that were held because they look like a price: the same words go when they are sent again. */
  const [priced, setPriced] = useState<string | null>(null)

  // The switch that lets customers ask at all: read only for who may see it, and only on the page that sends.
  const readsRules = sees && !order && companyId !== null && session.permissions.includes('shipping.settings.view')
  const [rules, setRules] = useState<PackageRules | null>(null)
  useEffect(() => {
    setRules(null)
    if (!readsRules || !companyId) return
    const stop = new AbortController()
    fetchRules(api, companyId, stop.signal).then(setRules, () => undefined)
    return () => stop.abort()
  }, [api, companyId, readsRules])
  const switchOn = async () => {
    if (!rules || !companyId) return
    setBusy('switch')
    try {
      const after = await saveRules(api, companyId, rules, { portalOn: true })
      setRules(after)
      doneWithUndo({ message: t('settings.turnedOn'), undo: async () => setRules(await saveRules(api, companyId, after, { portalOn: false })) })
    } catch {
      toast(t('error.any'), 'danger')
      fetchRules(api, companyId).then(setRules, () => undefined)
    } finally {
      setBusy(null)
    }
  }

  const turn = useRef(0)
  const told = useRef(onPackages)
  told.current = onPackages
  const load = useCallback(() => {
    if (!sees || !companyId) return
    const mine = ++turn.current
    fetchToDo(api, { companyId, orderId }).then(
      (value) => {
        if (mine !== turn.current) return
        setTodo({ state: 'ready', ...value })
        told.current?.([...value.answer, ...value.pack.filter((entry) => !allPacked(entry))])
      },
      () => (mine === turn.current ? setTodo((now) => (now.state === 'ready' ? now : { state: 'failed' })) : undefined),
    )
    if (wanted) fetchFull(api, wanted).then((value) => setAsked(value.package), () => setAsked(null))
  }, [api, companyId, orderId, sees, wanted])
  useEffect(() => load(), [load])
  useLive((change) => (LIVE.has(change.type) ? load() : undefined), load)

  const answer = todo.state === 'ready' ? inOrder(todo.answer) : []
  const pack = todo.state === 'ready' ? todo.pack.filter((entry) => !allPacked(entry)) : []
  const over = asked && ![...answer, ...pack].some((entry) => entry.id === asked.id) ? asked : null
  const find = (id: string): OfficePackage | null => [...answer, ...pack, ...(over ? [over] : [])].find((entry) => entry.id === id) ?? null

  useEffect(() => {
    if (wanted && todo.state === 'ready') document.getElementById(`package-${wanted}`)?.scrollIntoView({ block: 'center' })
  }, [wanted, todo.state, asked?.id])

  // ── the acts ──
  const said = useCallback(
    (error: unknown): string => {
      const code = refusalOf(error)
      return t(code && SAID_REFUSALS.has(code) ? `error.${code}` : 'error.any')
    },
    [t],
  )
  const act = async (of: OfficePackage, work: () => Promise<OfficePackage>, message: (after: OfficePackage) => string, inWindow = false, typed: string | null = null) => {
    setBusy(of.id)
    setProblem(null)
    try {
      const after = await work()
      setOpen(null)
      setChoices((now) => ({ ...now, [of.id]: {} }))
      const stepId = undoable(after)
      if (stepId) doneWithUndo({ message: message(after), undo: async (key) => void (await undoAnswer(api, after.id, stepId, key)), refusal: said, onAnswer: () => (load(), onMoved?.()) })
      else toast(message(after), 'success')
      onMoved?.()
    } catch (error) {
      if (inWindow) {
        setProblem(said(error))
        setPriced(refusalOf(error) === 'NAMES_A_PRICE' ? typed : null)
      }
      else toast(said(error), 'danger')
    } finally {
      setBusy(null)
      load()
    }
  }
  const named = (key: string) => (after: OfficePackage) => t(key, { name: packName(t, after), customer: after.party.name })
  const own = (of: OfficePackage): Choices => choices[of.id] ?? {}
  const paying = (of: OfficePackage): { readonly payer?: PayerChoice } => {
    const payer = payerOf(of, payers[of.id])
    return payer ? { payer } : {}
  }
  const choose = (of: OfficePackage, next: Choices) => setChoices((now) => ({ ...now, [of.id]: next }))
  const show = (window: Window) => {
    setProblem(null)
    setPriced(null)
    setOpen(window)
  }
  const readFull = (id: string) => {
    setFull({ id, value: null, failed: false })
    fetchFull(api, id).then((value) => setFull({ id, value, failed: false }), () => setFull({ id, value: null, failed: true }))
  }
  const actions: CardActions = {
    onYes: (of) => void act(of, () => sayYes(api, of, linesOf(of, own(of)), payerOf(of, payers[of.id])), named('done.yes')),
    onSend: (of) => void act(of, () => sendChange(api, of, { lines: linesOf(of, own(of)), ...paying(of) }), named('done.change')),
    onPayer: (of, payer) => setPayers((now) => ({ ...now, [of.id]: payer })),
    onChange: (of) => (readFull(of.id), show({ kind: 'change', id: of.id })),
    onNo: (of) => show({ kind: 'no', id: of.id }),
    onOther: (of, line) => (readFull(of.id), setOther({ id: of.id, line })),
    onFirst: (of, lineId, index) => choose(of, pickFirst(own(of), lineId, index)),
    onOffer: (of, lineId, index, on) => choose(of, offer(own(of), lineId, index, on)),
    onDoSo: (of) => void act(of, () => sendChange(api, of, { lines: benchLines(of) }), (after) => named(after.state === 'CHANGED' ? 'done.change' : 'done.doSo')(after)),
    onKeep: (of) => void act(of, () => keepAgreed(api, of), named('done.keep')),
    onStop: (of, word) => void act(of, () => answerStop(api, of, word), named(word === 'STOP' ? 'done.stop' : 'done.tooLate')),
    onTakeBack: (of) => (of.state === 'CHANGED' ? void act(of, () => takeBack(api, of), named('done.takenBack')) : show({ kind: 'back', id: of.id })),
    onAgain: (of) => void act(of, () => openAgain(api, of), named('done.again')),
  }

  // ── "New package…" ──
  const [draft, setDraft] = useState<NewDraft>(NEW_DRAFT)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [pieces, setPieces] = useState<{ readonly value: OfficePieces | null; readonly known: readonly Known[]; readonly failed: boolean }>({ value: null, known: [], failed: false })
  const key = useRef<string | null>(null)
  useEffect(() => void (key.current = null), [draft, customer])
  const readFor = (partyId: string) => {
    const next = customers.find((entry) => entry.partyId === partyId) ?? null
    setCustomer(next)
    setDraft(NEW_DRAFT)
    setPieces({ value: null, known: [], failed: false })
    if (!next) return
    const place = { companyId: next.companyId, partyId: next.partyId }
    // An address book this person may not read is simply not there: the address is typed.
    const addressBook: Promise<Party['addresses']> = session.permissions.includes('parties.view') ? orWithout(getParty(api, partyId).then((party) => party.addresses), []) : Promise.resolve([])
    Promise.all([fetchPieces(api, place), addressBook]).then(
      ([value, addresses]) => {
        const book: Known[] = addresses
          .filter((entry) => entry.status === 'ACTIVE' && entry.kinds.includes('SHIP_TO'))
          .map((entry) => ({ id: entry.id, from: 'own' as const, to: { from: 'OWN_ADDRESS' as const, name: entry.name ?? next.name, lines: [entry.line1, entry.line2].filter(Boolean).join(', '), postcode: entry.postalCode || null, city: entry.city, country: entry.country || null, phone: entry.phone ?? null } }))
        const known: Known[] = [...(value.last ? [{ id: 'last', from: 'last' as const, to: value.last.to }] : []), ...book]
        setPieces({ value, known, failed: false })
        setDraft({ ...NEW_DRAFT, to: known[0]?.to ?? null, ...(value.last ? { courier: value.last.courier } : {}) })
      },
      () => setPieces({ value: null, known: [], failed: true }),
    )
  }
  const make = async () => {
    const body = customer && pieces.value ? newPackageOf(customer, draft, pieces.value) : null
    if (!body) return
    setBusy('new')
    setProblem(null)
    key.current ??= newIdempotencyKey()
    try {
      const made = await makePackage(api, body, key.current)
      key.current = null
      setOpen(null)
      const stepId = undoable(made)
      if (stepId) doneWithUndo({ message: named('done.new')(made), undo: async (undoKey) => void (await undoAnswer(api, made.id, stepId, undoKey)), refusal: said, onAnswer: () => (load(), onMoved?.()) })
      onMoved?.()
    } catch (error) {
      setProblem(said(error))
    } finally {
      setBusy(null)
      load()
    }
  }

  const now = useMemo(() => new Date(), [todo])
  if (!sees || !companyId) return null
  if (order && (todo.state !== 'ready' || answer.length + pack.length === 0) && !over) return null
  const card = (entry: OfficePackage) => <PackageCard key={entry.id} words={words} prefix={prefix} pack={entry} choices={own(entry)} payer={payers[entry.id]} busy={busy === entry.id} mayAnswer={mayAnswer} mayPack={mayPack} late={kindOf(entry) !== 'WAITS' && isLate(entry.askedAt, now)} marked={entry.id === wanted} onHold={entry.shipments.some((shipment) => onHold?.has(shipment.shipmentId))} actions={actions} {...(onPack ? { onPack } : {})} onPieces={session.permissions.includes('shipping.manage') ? (shipmentId, packageId) => setSending({ shipmentId, packageId }) : undefined} />
  const newButton = mayAnswer && !order ? (
    <Button
      onClick={() => {
        setCustomer(null)
        setDraft(NEW_DRAFT)
        setPieces({ value: null, known: [], failed: false })
        show({ kind: 'new' })
        if (customers.length === 1) readFor(customers[0]!.partyId)
      }}
    >
      <Plus size={14} aria-hidden /> {t('group.new')}
    </Button>
  ) : null
  const shown = open && open.kind !== 'new' ? find(open.id) : null
  const otherPack = other ? find(other.id) : null
  const fullOf = (id: string) => (full?.id === id ? full : null)
  return (
    <section className="fw-opk" aria-label={t('group.ask')} lang={locale}>
      <div className="fw-opk-group">
        {answer.length > 0 ? (
          <h2>
            {t('group.ask')} <span className="fw-opk-n">{answer.length}</span>
          </h2>
        ) : (
          <span />
        )}
        {newButton}
      </div>
      {rules && !rules.company.portalOn ? <PackagesOff words={words} asked={todo.state === 'ready' && (todo.answer.length > 0 || todo.pack.length > 0)} busy={busy === 'switch'} onSwitch={session.permissions.includes('shipping.settings.manage') ? () => void switchOn() : null} /> : null}
      {todo.state === 'failed' ? (
        <Banner tone="danger" title={t('group.failed')} action={<Button size="sm" onClick={load}>{t('group.retry')}</Button>} />
      ) : null}
      {todo.state === 'reading' ? (
        <div role="status" aria-label={t('group.loading')}>
          <Skeleton height={72} />
        </div>
      ) : null}
      {over ? (
        <>
          <h2>{t('group.one')}</h2>
          {card(over)}
        </>
      ) : null}
      {answer.map(card)}
      {pack.length > 0 ? (
        <>
          <h2>
            {t('group.pack')} <span className="fw-opk-n">{pack.length}</span>
          </h2>
          {pack.map(card)}
        </>
      ) : null}
      {open?.kind === 'change' && shown ? (
        <ChangeWindow
          key={shown.id}
          words={words}
          pack={shown}
          choices={own(shown)}
          couriers={fullOf(shown.id)?.value?.couriers ?? []}
          busy={busy === shown.id}
          problem={problem}
          priced={priced}
          onFirst={(lineId, index) => choose(shown, pickFirst(own(shown), lineId, index))}
          onOther={(line) => setOther({ id: shown.id, line })}
          onSend={(change: ChangeInput) => void act(shown, () => sendChange(api, shown, change), (after) => named(after.state === 'CHANGED' ? 'done.change' : 'done.changed')(after), true, change.words ?? null)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'no' && shown ? <NoWindow words={words} pack={shown} busy={busy === shown.id} problem={problem} priced={priced} onSay={(code, own) => void act(shown, () => sayNo(api, shown, code, own, own !== null && own === priced), named('done.no'), true, own)} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'back' && shown ? <TakeBackWindow words={words} pack={shown} busy={busy === shown.id} problem={problem} onTakeBack={() => void act(shown, () => takeBack(api, shown), named('done.takenBack'), true)} onClose={() => setOpen(null)} /> : null}
      {other && otherPack ? (
        <OtherPieceWindow
          words={words}
          pack={otherPack}
          line={other.line}
          full={fullOf(otherPack.id)?.value ?? null}
          failed={fullOf(otherPack.id)?.failed ?? false}
          onTake={(piece) => {
            choose(otherPack, addPiece(own(otherPack), other.line, piece))
            setOther(null)
          }}
          onClose={() => setOther(null)}
        />
      ) : null}
      {sending ? <SendPieces shipmentId={sending.shipmentId} packageId={sending.packageId} onClose={() => setSending(null)} onDone={() => (load(), onMoved?.())} /> : null}
      {open?.kind === 'new' ? (
        <NewPackageWindow words={words} customers={customers} customer={customer} pieces={pieces.value} known={pieces.known} failed={pieces.failed} draft={draft} busy={busy === 'new'} problem={problem} onCustomer={readFor} onDraft={setDraft} onMake={() => void make()} onClose={() => setOpen(null)} />
      ) : null}
    </section>
  )
}
