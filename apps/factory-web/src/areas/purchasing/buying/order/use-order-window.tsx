'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { whatsappHref, type OrderHow } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { UNDO_NOTICE_WAIT_MS } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { isApiError } from '../../../../lib/api/errors'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeSession } from '../../../../lib/session/context'
import { useUndo } from '../../../../lib/undo/use-undo'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { findSuppliers, firstPlant, listSites, type SiteOption, type SupplierOption } from '../../../_shared/buying/api'
import { readProblem, todayIn, type Loaded } from '../../../_shared/buying/model'
import { getOrder } from '../../orders/api'
import { findThings, goNow, orderBack, orderNow, readOrderWindow, type OrderPlace, type OrderThing, type OrderWindowFacts, type Pressed, type RequestRef, type Uom } from '../api'
import { asTyped, bodyOf, joined, lineKey, linesFrom, NO_PRICE_STOP, oneDot, orderHeld, orderRefusal, priceAsTyped, usualHow, type OrderDraft, type OrderProblem, type WindowLine } from '../model'
import { OrderWindow } from '../view/OrderWindow'
import { useBuyingWords } from '../words'
import { useBackHere } from './use-back-here'
import { pageTimeZone } from '../../../../lib/i18n/clock'
import { useOfficeScope } from '../../../../shell/scope/scope-context'
import { moveParty } from '../../../parties/_shared/api'
import { setStatus } from '../../suppliers/depth/api'

/**
 * The "Order from …" window, for every page that orders: Buying › To buy (the ticked things of a supplier), a thing of the stock, a new
 * order by hand, and a draft that waits under "Ordered". It reads the facts, keeps what the person typed, sends ONE command and says what
 * happened with its Undo (the server holds the order while the Undo stands). WhatsApp opens beside the app with the text; the person sends
 * it there.
 */

export interface OrderAsk {
  readonly place: OrderPlace
  readonly requests: readonly RequestRef[]
  /** Numbers typed on the page already, by the line's key. */
  readonly typed?: Readonly<Record<string, string>>
  /** A thing that is not on the list (a material of the stock): it stands in the window with the number still to type. */
  readonly things?: readonly { readonly thing: OrderThing; readonly quantity: string }[]
}

/** A thing somebody wants to buy that has no supplier yet: it goes on into the window of the supplier the person picks. */
export interface OrderFor {
  readonly companyId: string
  readonly siteId: string
  readonly name: string
  /** What the list "To buy" says of it already, so that line is done with the order. */
  readonly requests: readonly RequestRef[]
  /** Numbers for those lines, by their key. */
  readonly typed: Readonly<Record<string, string>>
  readonly item: { readonly id: string; readonly code: string }
  readonly colourId: string | null
  /** As typed; '' when the number is still to say. */
  readonly quantity: string
  readonly uom: Uom
}

export type OrderWindowState = {
  /** NEW: an order of the window's lines. DRAFT: an order that waits; its lines are changed on its own page. */
  readonly kind: 'NEW' | 'DRAFT'
  /** The draft's number and version. */
  readonly draftOrder: { readonly id: string; readonly number: string; readonly version: number } | null
  readonly facts: Loaded<OrderWindowFacts>
  readonly draft: OrderDraft
  /** Picking the supplier and the site first (a new order by hand); null: they are known. */
  readonly pick: { /** The plants were read: none then means that there is none yet. */ readonly read?: boolean; readonly sites: readonly SiteOption[]; readonly siteId: string; readonly q: string; readonly found: readonly SupplierOption[]; /** The thing it is for. */ readonly thing: string | null } | null
  /** "+ Another thing": what was typed and what the supplier sells that matches; null: closed. */
  readonly adding: { readonly q: string; readonly found: readonly OrderThing[] | null } | null
  readonly busy: OrderHow | 'LATER' | null
  readonly problem: OrderProblem | null
}

const EMPTY: OrderDraft = { companyId: '', siteId: '', supplierId: '', contactId: null, lines: [], needDate: '', note: '', how: 'MAIL' }

export function useOrderWindow(input: { readonly api: ApiClient; readonly prefix: string; readonly companyId: string | null; readonly seesCost: boolean; readonly maySend: boolean; readonly onChanged: () => void }) {
  const { api, prefix, companyId, seesCost, maySend, onChanged } = input
  const chosen = useOfficeScope().siteId
  const t = useBuyingWords()
  const comma = useLocale() === 'it'
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const { permissions } = useOfficeSession()
  const mayAddSupplier = permissions.includes('parties.manage')
  const mayWriteCompany = permissions.includes('companies.manage')
  const mayAddSite = permissions.includes('sites.manage')
  const [state, setState] = useState<OrderWindowState | null>(null)
  const [stops, setStops] = useState<{ readonly how: OrderHow | 'LATER'; readonly warnings: readonly OverrideWarning[]; readonly problem: string | null; /** What was said yes to already in this press. */ readonly passed: OverrideInput | undefined } | null>(null)
  /** Orders pressed a moment ago: the list says "goes now" for them until the server has sent them. */
  const [going, setGoing] = useState<readonly string[]>([])
  const [approving, setApproving] = useState(false)
  const key = useRef(newIdempotencyKey())
  const read = useRef(0)
  const now = useRef(state)
  now.current = state
  const today = todayIn(pageTimeZone())

  const change = useCallback((next: (current: OrderWindowState) => OrderWindowState) => setState((current) => (current ? next(current) : current)), [])

  const load = useCallback(
    async (ask: OrderAsk) => {
      const id = ++read.current
      change((current) => ({ ...current, facts: { status: 'loading' }, problem: null }))
      try {
        const facts = await readOrderWindow(api, { ...ask.place, requests: ask.requests.map(({ kind, id: requestId }) => ({ kind, id: requestId })) })
        if (id !== read.current) return
        const added = (ask.things ?? []).map(({ thing, quantity }): WindowLine => handLine(thing, quantity, comma))
        change((current) => ({ ...current, facts: { status: 'ready', value: facts }, draft: { ...current.draft, contactId: facts.contact?.id ?? null, lines: [...linesFrom(facts, ask.typed ?? {}, comma), ...added], needDate: facts.needDate ?? '', how: usualHow(facts) } }))
      } catch (error) {
        if (id === read.current) change((current) => ({ ...current, facts: { status: 'error', problem: readProblem(error) } }))
      }
    },
    [api, change, comma],
  )

  const last = useRef<OrderAsk | null>(null)
  const open = useCallback(
    (ask: OrderAsk) => {
      key.current = newIdempotencyKey()
      last.current = ask
      setState({ kind: 'NEW', draftOrder: null, facts: { status: 'loading' }, draft: { ...EMPTY, ...ask.place }, pick: null, adding: null, busy: null, problem: null })
      void load(ask)
    },
    [load],
  )

  /** A new order by hand: the supplier first, then the things; `wanted`: the thing it is for stands in it already. */
  const wants = useRef<OrderFor | null>(null)
  const openNew = useCallback(async (wanted: OrderFor | null = null) => {
    key.current = newIdempotencyKey()
    last.current = null
    wants.current = wanted
    setState({ kind: 'NEW', draftOrder: null, facts: { status: 'loading' }, draft: EMPTY, pick: { sites: [], siteId: wanted?.siteId ?? '', q: '', found: [], thing: wanted?.name ?? null }, adding: null, busy: null, problem: null })
    try {
      const [sites, found] = await Promise.all([listSites(api, companyId), findSuppliers(api, '')])
      change((current) => (current.pick ? { ...current, pick: { ...current.pick, read: true, sites, siteId: current.pick.siteId || (firstPlant(sites, chosen)?.id ?? ''), found: current.pick.q ? current.pick.found : found } } : current))
    } catch (error) {
      change((current) => ({ ...current, facts: { status: 'error', problem: readProblem(error) } }))
    }
  }, [api, change, chosen, companyId])

  const search = useCallback(
    async (q: string) => {
      const id = ++read.current
      change((current) => (current.pick ? { ...current, pick: { ...current.pick, q } } : current))
      try {
        const found = await findSuppliers(api, q)
        if (id === read.current) change((current) => (current.pick ? { ...current, pick: { ...current.pick, found } } : current))
      } catch {
        // The box keeps what it found; the next letter asks again.
      }
    },
    [api, change],
  )

  const pickSupplier = useCallback(
    async (supplierId: string) => {
      const pick = now.current?.pick
      const site = pick?.sites.find((entry) => entry.id === pick.siteId)
      if (!pick || !site) return
      const place = { companyId: site.companyId, siteId: site.id, supplierId }
      const wanted = wants.current
      if (!wanted) return open({ place, requests: [] })
      // The line of the list goes to the plant that misses it; brought to another plant it is a thing by hand.
      if (wanted.requests.length > 0 && wanted.siteId === site.id) return open({ place, requests: wanted.requests, typed: wanted.typed })
      const id = ++read.current
      try {
        const things = await thingOf(api, { ...wanted, companyId: site.companyId }, supplierId)
        if (id !== read.current) return
        if (things.length === 0) toast(t('notBought', { thing: wanted.name }), 'warning')
        open({ place, requests: [], things })
      } catch (error) {
        if (id === read.current) change((current) => ({ ...current, facts: { status: 'error', problem: readProblem(error) } }))
      }
    },
    [api, change, open, t, toast],
  )

  // Back from the page where a new supplier was written down: the names are read again.
  useBackHere(Boolean(state?.pick), () => void search(now.current?.pick?.q ?? ''))

  /** A draft that waits: read as it is, sent as it is. */
  const openDraft = useCallback(
    async (orderId: string) => {
      key.current = newIdempotencyKey()
      last.current = null
      const id = ++read.current
      setState({ kind: 'DRAFT', draftOrder: null, facts: { status: 'loading' }, draft: EMPTY, pick: null, adding: null, busy: null, problem: null })
      try {
        const order = await getOrder(api, orderId)
        const place = { companyId: order.companyId, siteId: order.siteId, supplierId: order.partyId }
        const facts = await readOrderWindow(api, { ...place, requests: [] })
        if (id !== read.current) return
        const lines = order.lines
          .filter((line) => !line.ended)
          .map((line): WindowLine => ({
            key: line.id,
            request: null,
            item: { id: line.itemId, code: line.item.code, name: line.item.name, kind: line.item.kind },
            colour: line.colour && line.itemColourId ? { id: line.itemColourId, ...line.colour } : null,
            supplierCode: line.supplierArticleCode,
            uom: line.uom as WindowLine['uom'],
            uoms: [line.uom as WindowLine['uom']],
            quantity: asTyped(line.quantity, comma),
            price: Number(line.unitPrice ?? '0') > 0 ? priceAsTyped(line.unitPrice, comma) : '',
            priceFrom: seesCost && !(Number(line.unitPrice ?? '0') > 0) ? null : 'AGREED',
            orders: [],
            always: null,
            askedBy: null,
            replacement: null,
          }))
        const days = order.lines.map((line) => line.needDate).sort()
        change((current) => ({
          ...current,
          draftOrder: { id: order.id, number: order.number, version: order.version },
          facts: { status: 'ready', value: facts },
          draft: { ...current.draft, ...place, contactId: order.contactId, lines, needDate: order.requestedDate ?? days[0] ?? facts.needDate ?? '', note: order.note ?? '', how: usualHow(facts) },
        }))
      } catch (error) {
        if (id === read.current) change((current) => ({ ...current, facts: { status: 'error', problem: readProblem(error) } }))
      }
    },
    [api, change, comma, seesCost],
  )

  const close = useCallback(() => {
    if (now.current?.busy) return
    read.current += 1
    setState(null)
    setStops(null)
  }, [])

  // ---- the press ----
  const said = useCallback(
    (result: Pressed, supplier: string, back: 'LIST' | 'DRAFT', href: string | null) => {
      const number = result.order.number
      if (result.going === null) return toast(t('done.later', { number }), 'success')
      setGoing((ids) => [...ids, result.order.id])
      setTimeout(() => setGoing((ids) => ids.filter((id) => id !== result.order.id)), UNDO_NOTICE_WAIT_MS + 5_000)
      const words = oneDot(result.waitsForYes ? t(result.waitsForYes.approver ? 'done.yesOf' : 'done.yes', { number, person: result.waitsForYes.approver ?? '' }) : t(`done.${result.going.how}`, { number, supplier }))
      doneWithUndo({
        message: href ? (
          <>
            {words}{' '}
            <a className="fw-undo-link" href={href} target="_blank" rel="noopener noreferrer">
              {t('done.openChat')}
            </a>
          </>
        ) : (
          words
        ),
        undone: t(back === 'LIST' ? 'done.backList' : 'done.backDraft', { number }),
        undo: async (undoKey) => {
          await orderBack(api, result.order.id, back, undoKey)
          setGoing((ids) => ids.filter((id) => id !== result.order.id))
        },
        onAnswer: onChanged,
      })
    },
    [api, doneWithUndo, onChanged, t, toast],
  )

  const press = useCallback(
    async (how: OrderHow | 'LATER', passed?: OverrideInput) => {
      const current = now.current
      if (!current || current.busy || current.facts.status !== 'ready') return
      // A draft that waits is checked by the server as it is; a day that is past is asked then.
      if (current.kind === 'NEW' && orderHeld(current.draft, today, seesCost)) return
      const supplier = current.facts.value.supplier.name
      const own = bodyOf(current.draft, how, seesCost, t('window.noPriceReason'))
      const override = joined(own.override, passed)
      // A tab opened by the press itself is never blocked; it gets its address when the order has its number.
      const tab = how === 'WHATSAPP' ? window.open('', '_blank') : null
      change((state) => ({ ...state, busy: how, problem: null }))
      try {
        const waiting = current.draftOrder
        const result = waiting && how !== 'LATER' ? await goNow(api, waiting, how, override, key.current) : await orderNow(api, { ...own, ...(override ? { override } : {}) }, key.current)
        const href = result.chat ? whatsappHref(result.chat.digits, result.chat.text) : null
        if (tab && href) {
          tab.opener = null
          tab.location.href = href
        } else tab?.close()
        setState(null)
        setStops(null)
        said(result, supplier, waiting ? 'DRAFT' : 'LIST', href)
        onChanged()
      } catch (error) {
        tab?.close()
        // A new try is a new act.
        key.current = newIdempotencyKey()
        const warnings = overrideWarningsOf(error)
        change((state) => ({ ...state, busy: null, problem: warnings ? null : orderRefusal(error) }))
        setStops((shown) => (warnings ? { how, warnings: warnings.filter((warning) => warning.code !== NO_PRICE_STOP || !own.override), problem: null, passed } : shown ? { ...shown, problem: null } : null))
        if (!warnings) setStops(null)
      }
    },
    [api, change, onChanged, said, seesCost, t, today],
  )

  const setDraft = useCallback((next: Partial<OrderDraft>) => change((current) => ({ ...current, draft: { ...current.draft, ...next }, problem: null })), [change])
  const addThing = useCallback(
    (thing: OrderThing) =>
      change((current) => {
        const line = handLine(thing, '', comma)
        const lines = current.draft.lines.some((entry) => entry.key === line.key) ? current.draft.lines : [...current.draft.lines, line]
        return { ...current, adding: null, draft: { ...current.draft, lines } }
      }),
    [change, comma],
  )
  const finding = useRef(0)
  const find = useCallback(
    async (q: string | null) => {
      if (q === null) return change((current) => ({ ...current, adding: null }))
      const place = now.current?.draft
      if (!place) return
      const id = ++finding.current
      change((current) => ({ ...current, adding: { q, found: current.adding?.found ?? null } }))
      try {
        const found = await findThings(api, { companyId: place.companyId, supplierId: place.supplierId, q })
        if (id === finding.current) change((current) => (current.adding ? { ...current, adding: { ...current.adding, found } } : current))
      } catch {
        if (id === finding.current) change((current) => (current.adding ? { ...current, adding: { ...current.adding, found: [] } } : current))
      }
    },
    [api, change],
  )

  /** The supplier is approved here; what is typed in the window stays. The way back stands on the supplier's own page. */
  const approve = async () => {
    const facts = now.current?.facts.status === 'ready' ? now.current.facts.value : null
    if (!facts?.potential || approving) return
    setApproving(true)
    try {
      if (facts.potential.of === 'PARTY') await moveParty(api, facts.supplier.id, 'activate', { version: facts.potential.version })
      else await setStatus(api, facts.supplier.id, { version: facts.potential.version, status: 'APPROVED', reason: null }, newIdempotencyKey())
      change((current) => (current.facts.status === 'ready' && current.facts.value.supplier.id === facts.supplier.id ? { ...current, facts: { status: 'ready', value: { ...current.facts.value, potential: null } }, problem: null } : current))
      toast(t('window.potential.done', { supplier: facts.supplier.name }), 'success')
    } catch (error) {
      // A paper that must be there first is named by the server.
      toast(isApiError(error) && error.kind === 'conflict' ? error.message : t('window.potential.failed'), 'danger')
      // A colleague may have been first: how the supplier stands now is read again, and what is typed stays.
      const { companyId: company, siteId } = now.current?.draft ?? { companyId: '', siteId: '' }
      const fresh = await readOrderWindow(api, { companyId: company, siteId, supplierId: facts.supplier.id, requests: [] }).catch(() => null)
      if (fresh) change((current) => (current.facts.status === 'ready' && current.facts.value.supplier.id === facts.supplier.id ? { ...current, facts: { status: 'ready', value: { ...current.facts.value, potential: fresh.potential } } } : current))
    } finally {
      setApproving(false)
    }
  }

  const element: ReactNode = state ? (
    <>
      <OrderWindow
        model={{ ...state, today, prefix, seesCost, maySend, mayAddSupplier, mayWriteCompany, mayAddSite, companyId, approving }}
        actions={{
          onDraft: setDraft,
          onAdd: addThing,
          onFind: (q) => void find(q),
          onPress: (how) => void press(how),
          onClose: close,
          onRetry: () => (last.current ? void load(last.current) : close()),
          onSite: (siteId) => change((current) => (current.pick ? { ...current, pick: { ...current.pick, siteId } } : current)),
          onSearch: (q) => void search(q),
          onSupplier: (supplierId) => void pickSupplier(supplierId),
          onApprove: () => void approve(),
        }}
      />
      <DoItAnywayWindow open={stops !== null} onClose={() => setStops(null)} warnings={stops?.warnings ?? []} problem={stops?.problem ?? null} act={{ words: t(stops?.how === 'LATER' ? 'window.later' : `window.press.${stops?.how ?? 'MAIL'}`), run: (passed) => void press(stops?.how ?? 'MAIL', joined(stops?.passed, passed)), busy: state.busy !== null }} />
    </>
  ) : null

  return { open, openNew, openDraft, close, state, going, element }
}

/** One material as this supplier's window takes it, with the number that is missing; none: it is not bought (archived, or we make it). */
export async function thingOf(api: ApiClient, wanted: Pick<OrderFor, 'companyId' | 'item' | 'colourId' | 'quantity' | 'uom'>, supplierId: string): Promise<NonNullable<OrderAsk['things']>> {
  const things = await findThings(api, { companyId: wanted.companyId, supplierId, q: '', itemId: wanted.item.id })
  const thing = things.find((entry) => entry.item.id === wanted.item.id && (entry.colour?.id ?? null) === wanted.colourId)
  return thing ? [{ thing, quantity: thing.uom === wanted.uom ? wanted.quantity : '' }] : []
}

function handLine(thing: OrderThing, quantity: string, comma: boolean): WindowLine {
  return {
    key: lineKey(null, thing.item.id, thing.colour?.id ?? null),
    request: null,
    item: thing.item,
    colour: thing.colour,
    supplierCode: thing.supplierCode,
    uom: thing.uom,
    uoms: thing.uoms,
    quantity,
    price: priceAsTyped(thing.unitPrice, comma),
    priceFrom: thing.priceFrom,
    orders: [],
    always: null,
    askedBy: null,
    replacement: null,
  }
}
