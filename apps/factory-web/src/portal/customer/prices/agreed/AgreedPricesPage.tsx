'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Button, Spinner } from '@nexus/ui/primitives'
import { Banner } from '@nexus/ui/components'
import { PORTAL_AGREED_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { listFilter, termOfAddress } from '../../../../list-frame/filters/model' // N33 F1
import { ListFilterBar, NoRowsWithFilters } from '../../../../list-frame/filters/ListFilterBar'
import { WithMessages } from '../../../../record-panels/i18n'
import { useT } from '../../../../lib/i18n/provider'
import { AgreedGrid } from '../../../../lib/agreed-grid/view/AgreedGrid'
import { AgreedNote } from '../../../../lib/agreed-grid/view/AgreedNote'
import { PricesShut } from '../../../../lib/agreed-grid/view/PricesShut'
import { NS, READ_ONLY, refusalWhyOf, type AgreedAct, type AgreedAnswer } from '../../../../lib/agreed-grid/model'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../../shell/frame'
import type { AgreedSheet } from '../../../../lib/agreed-grid/schema'
import { undoLost } from '../../../../lib/undo/model'
import { useUndo } from '../../../../lib/undo/use-undo'
import { pricesBandOf } from '../band'
import { readPortalAgreed, runPortalAct, takeAsksBack, undoYes, yesKeys, type PortalAgreedRead } from './api'
import { AGREED_EVENT, asksIn, portalDoorOf, portalMayOf, shownSheet } from './model'
import { pageYear } from '../../../../lib/i18n/clock'
import { FootWaits } from '../../../shell/FootWaits'

/**
 * owr-s4-3 step 3.3 — the customer's Orders › Agreed prices (`/p/<party>/agreed-prices`; design § 5d; prototype sheet.js
 * `priceListPage('portal')`, portal.js:164): the band "Agreed prices 2027", the note (the portal's words) with "Prices", then ONE agreed
 * grid card "Your agreed prices" — Yes on an offer, Yes to all, Ask (with a wish or none), Ask for a better price, Ask the factory for a
 * price, Quantity step; never a price typed. Only a role that sees prices opens it (else the shut page, nothing read); the acts need the
 * answer right (the read's `may`). Reads again on `agreed_price.changed` (the portal's live channel) and after a stale act.
 * N33 F1: the office's filter bar above the note (PORTAL_AGREED_FILTERS: product, leather, asked; the year stays the page's own), its term in
 * the address (`?f=`), asked on the server; an act's whole answer is kept under the same bar (`shownSheet`, the server's rule).
 */
export function PortalAgreedPricesPage() {
  return (
    <WithMessages namespaces={[NS, 'lists', 'list-filters' /* the bar over the list comes with it */]}>
      <Door />
    </WithMessages>
  )
}

function Door() {
  const frame = usePortalFrame()
  const seesPrices = frame.access ? frame.access.role?.seesPrices === true : null
  const door = portalDoorOf(frame.me.permissions, seesPrices)
  if (door === 'shut') return <Shut />
  if (door === 'wait') return <Waiting />
  return <Open />
}

/** owr-s4-10 (A11): before a read gives the year (the shut page, the wait) the title says the day's year (lead 68 § 7.6). */
const dayYear = (): number => pageYear()

function Shut() {
  const t = useT(NS)
  const { prefix } = usePortalFrame()
  usePortalBand(pricesBandOf(t, 'agreed', prefix, dayYear()))
  return (
    <div className="fw-agr-page">
      <PricesShut door="portal" />
    </div>
  )
}

function Waiting() {
  const t = useT(NS)
  const { prefix } = usePortalFrame()
  usePortalBand(pricesBandOf(t, 'agreed', prefix, dayYear()))
  return (
    <div className="fw-agr-page">
      <FootWaits />
      <p className="fw-agr-loading" role="status">
        <Spinner size={14} />
        {t('page.reading')}
      </p>
    </div>
  )
}

type Read = { readonly status: 'loading' } | { readonly status: 'failed' } | { readonly status: 'ready'; readonly value: PortalAgreedRead }

type YesCells = NonNullable<PortalAgreedRead['waiting']>[number]['cells']
/** The yeses whose Undo stands on the screen, until when: each press is offered once, also when the page is left and opened again. */
const offered = new Map<string, number>()
const pressOf = (cells: YesCells): string => cells.map(({ ref, stepId }) => `${ref.styleId}|${ref.materialValueId}|${stepId}`).sort().join(',')
function offersNow(cells: YesCells, seconds: number): boolean {
  const press = pressOf(cells)
  if ((offered.get(press) ?? 0) > Date.now()) return false
  offered.set(press, Date.now() + seconds * 1000)
  return true
}

/** A live change is read once the burst is over. */
const REREAD_MS = 400

function Open() {
  const api = usePortalApi()
  const frame = usePortalFrame()
  const t = useT(NS)
  const router = useRouter()
  const pathname = usePathname()
  // N33 F1: the filter bar's term lives in the address (`?f=`): a link, Back and a reload keep it; a change reads again.
  const f = termOfAddress(useSearchParams())
  const [read, setRead] = useState<Read>({ status: 'loading' })
  const [reloading, setReloading] = useState(false)
  const control = useRef<AbortController | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(() => {
    control.current?.abort()
    const abort = new AbortController()
    control.current = abort
    setReloading(true)
    readPortalAgreed(api, undefined, abort.signal, f)
      .then((value) => !abort.signal.aborted && setRead({ status: 'ready', value }))
      // A failed read is never drawn as empty: what was read stays, else the page says it failed.
      .catch(() => !abort.signal.aborted && setRead((current) => (current.status === 'ready' ? current : { status: 'failed' })))
      .finally(() => !abort.signal.aborted && setReloading(false))
  }, [api, f])
  useEffect(() => {
    load()
    return () => {
      control.current?.abort()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [load])
  const later = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(load, REREAD_MS)
  }, [load])
  usePortalLive({ onChange: (change) => change.type === AGREED_EVENT && later(), onReconnect: later })

  const value = read.status === 'ready' ? read.value : null
  const hasValue = value !== null
  const mayYes = value?.may.yes ?? false
  const mayAsk = value?.may.ask ?? false
  // One object while the read's `may` stays the same (the grid draws its cells again when it changes).
  const may = useMemo(() => (hasValue ? portalMayOf({ may: { yes: mayYes, ask: mayAsk } }) : READ_ONLY), [hasValue, mayYes, mayAsk])
  usePortalBand(pricesBandOf(t, 'agreed', frame.prefix, value ? value.year : dayYear()))

  const { doneWithUndo } = useUndo()
  // N33 F1: an act's answer is the whole sheet; the page keeps of it what the bar keeps.
  const show = useCallback((sheet: AgreedSheet) => setRead((current) => (current.status === 'ready' ? { status: 'ready', value: { ...current.value, waiting: [], sheet: shownSheet(sheet, f) } } : current)), [f])
  const offerUndo = useCallback(
    (year: number, cells: YesCells, seconds: number) => {
      if (!offersNow(cells, seconds)) return
      doneWithUndo({
        message: cells.length === 1 ? t('said.yesOne') : t('said.yesMany', { count: cells.length }),
        seconds,
        undone: t('said.undone'),
        undo: async (key) => {
          show((await undoYes(api, { year, cells }, key)).sheet)
          offered.delete(pressOf(cells))
        },
        onAnswer: load,
      })
    },
    [api, doneWithUndo, load, show, t],
  )
  // A yes that still waits when the page is opened again, or whose answer was lost: it can be taken back all the same.
  useEffect(() => {
    for (const press of value?.waiting ?? []) offerUndo(value!.year, press.cells, press.undoSeconds)
  }, [value, offerUndo])
  const keyOf = useRef(yesKeys())
  const onAct = useCallback(
    async (act: AgreedAct): Promise<AgreedAnswer> => {
      const year = read.status === 'ready' ? read.value.year : null
      if (year === null) return { ok: false, why: 'failed' }
      try {
        const answer = await runPortalAct(api, year, act, read.status === 'ready' ? read.value.sheet : undefined, keyOf.current)
        show(answer.sheet)
        // The customer's yes waits some seconds on the server, an ask until it is answered: both are said with their Undo.
        if (act.kind === 'yes' && answer.count > 0 && answer.undoSeconds) {
          offerUndo(year, act.cells.map(({ ref, stepId }) => ({ ref, stepId })), answer.undoSeconds)
          return { ok: true, count: answer.count, said: true }
        }
        const before = read.status === 'ready' ? asksIn(read.value.sheet) : new Set<string>()
        const askIds = act.kind === 'ask' ? [...asksIn(answer.sheet)].filter((id) => !before.has(id)) : []
        if (askIds.length > 0) {
          doneWithUndo({ message: askIds.length === 1 ? t('said.asked') : t('said.askedMany', { count: askIds.length }), undone: t('said.undone'), undo: async (key) => show((await takeAsksBack(api, { year, askIds }, key)).sheet), onAnswer: load })
          return { ok: true, count: answer.count, said: true }
        }
        return { ok: true, count: answer.count }
      } catch (error) {
        const why = refusalWhyOf(error, act.kind)
        // Stale: read again. No answer at all: the server may have done it, and the read says so.
        if (why === 'stale' || why === 'gone' || undoLost(error)) load()
        return { ok: false, why }
      }
    },
    [api, doneWithUndo, load, offerUndo, read, show, t],
  )
  // N33 F1: no saved views in the portal; the bar asks the server for its choices (the rows on screen are already the bar's).
  const bar = listFilter(PORTAL_AGREED_FILTERS, {
    term: f,
    onTerm: (term) => {
      const next = new URLSearchParams()
      if (term) next.set('f', term)
      const qs = next.toString()
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
    },
    words: {},
  })

  return (
    <div className="fw-agr-page">
      <ListFilterBar filter={bar} />
      <AgreedNote door="portal" readOnly={!(value?.may.yes || value?.may.ask)} />
      {read.status === 'loading' && <FootWaits />}
      {read.status === 'loading' && (
        <p className="fw-agr-loading" role="status">
          <Spinner size={14} />
          {t('page.reading')}
        </p>
      )}
      {read.status === 'failed' && (
        <Banner
          tone="danger"
          title={t('page.failed')}
          action={
            <Button
              size="sm"
              onClick={() => {
                setRead({ status: 'loading' })
                load()
              }}
            >
              {t('page.retry.portal')}
            </Button>
          }
        />
      )}
      {value && <AgreedGrid door="portal" sheet={value.sheet} may={may} reloading={reloading} onAct={onAct} />}
      {f !== '' && value !== null && value.sheet.rows.length === 0 && <NoRowsWithFilters filter={bar} />}
    </div>
  )
}
