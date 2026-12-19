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
import { readPortalAgreed, runPortalAct, type PortalAgreedRead } from './api'
import { AGREED_EVENT, PRICES_PATH, portalDoorOf, portalMayOf, shownSheet } from './model'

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
    <WithMessages namespaces={[NS, 'lists']}>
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
const dayYear = (): number => new Date().getFullYear()

function Shut() {
  const t = useT(NS)
  usePortalBand({ title: t('page.title', { year: dayYear() }) })
  return (
    <div className="fw-agr-page">
      <PricesShut door="portal" />
    </div>
  )
}

function Waiting() {
  const t = useT(NS)
  usePortalBand({ title: t('page.title', { year: dayYear() }) })
  return (
    <div className="fw-agr-page">
      <p className="fw-agr-loading" role="status">
        <Spinner size={14} />
        {t('page.reading')}
      </p>
    </div>
  )
}

type Read = { readonly status: 'loading' } | { readonly status: 'failed' } | { readonly status: 'ready'; readonly value: PortalAgreedRead }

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
  usePortalBand({ title: t('page.title', { year: value ? value.year : dayYear() }) })

  const onAct = useCallback(
    async (act: AgreedAct): Promise<AgreedAnswer> => {
      const year = read.status === 'ready' ? read.value.year : null
      if (year === null) return { ok: false, why: 'failed' }
      try {
        const answer = await runPortalAct(api, year, act, read.status === 'ready' ? read.value.sheet : undefined)
        // N33 F1: the answer is the whole sheet; the page keeps of it what the bar keeps.
        setRead((current) => (current.status === 'ready' ? { status: 'ready', value: { ...current.value, sheet: shownSheet(answer.sheet, f) } } : current))
        return { ok: true, count: answer.count }
      } catch (error) {
        const why = refusalWhyOf(error, act.kind)
        if (why === 'stale' || why === 'gone') load()
        return { ok: false, why }
      }
    },
    [api, f, load, read],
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
      <AgreedNote door="portal" pricesHref={`${frame.prefix}${PRICES_PATH}`} />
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
