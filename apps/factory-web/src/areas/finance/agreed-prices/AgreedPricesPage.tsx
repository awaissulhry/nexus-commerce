'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Spinner } from '@nexus/ui/primitives'
import { Banner, EmptyState } from '@nexus/ui/components'
import { DetailHeader } from '@nexus/ui/patterns'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useT } from '../../../lib/i18n/provider'
import { useLiveBus } from '../../../shell/live/use-live'
import { useBandSlot } from '../../../shell/office/band-slot'
import { AgreedGrid } from '../../../lib/agreed-grid/view/AgreedGrid'
import { AgreedNote } from '../../../lib/agreed-grid/view/AgreedNote'
import { CustomerChips } from '../../../lib/agreed-grid/view/CustomerChips'
import { PricesShut } from '../../../lib/agreed-grid/view/PricesShut'
import { NS, refusalWhyOf, type AgreedAct, type AgreedAnswer, type AgreedMay } from '../../../lib/agreed-grid/model'
import type { AgreedSheet } from '../../../lib/agreed-grid/schema'
import { readAgreed, runOfficeAct, type OfficeAgreedRead } from './api'
import { AGREED_EVENT, PRICES_BY_CUSTOMER_PATH, chosenIn, officeDoorOf, shownSheets, withSheet } from './model'

/**
 * owr-s4-3 step 3.2 — Finance › Agreed prices (design § 5e; prototype sheet.js `priceListPage('office')`, office.js:113): the page head
 * "Agreed prices 2027" (the year of the read) in the shell's band row, the customer chips ("All customers" + one per customer), the note
 * with "Prices by customer", then ONE agreed grid card per customer shown. Only a person with the price right opens it (pricelists.view
 * AND the price grain; the nav row's gate is BASE's `ALSO_NEEDS`): anybody else gets the shut page and NOTHING is read. Writes need
 * pricelists.manage too (else the grid reads only). Reads again on `agreed_price.changed` (coalesced) and after a stale write.
 */
export function AgreedPricesPage() {
  return (
    <WithMessages namespaces={[NS, 'lists']}>
      <Door />
    </WithMessages>
  )
}

function Door() {
  const session = useOfficeSession()
  const t = useT(NS)
  // One object while the person's permissions stay the same (the grid draws its cells again when `may` changes).
  const door = useMemo(() => officeDoorOf(session.permissions), [session.permissions])
  if (!door.open) {
    return (
      <>
        <PageHead title={t('page.titleNoYear')} />
        <div className="fw-agr-page">
          <PricesShut door="office" />
        </div>
      </>
    )
  }
  return <Open may={door.may} />
}

type Read = { readonly status: 'loading' } | { readonly status: 'failed' } | { readonly status: 'ready'; readonly value: OfficeAgreedRead }

/** A live change is read once the burst is over (several cells of one act send several events). */
const REREAD_MS = 400

function Open({ may }: { may: AgreedMay }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(NS)
  const [read, setRead] = useState<Read>({ status: 'loading' })
  const [reloading, setReloading] = useState(false)
  const [chosen, setChosen] = useState<string | null>(null)
  const control = useRef<AbortController | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /** Reads every customer's sheet; a re-read keeps what is on screen under the grid's veil, and a failed re-read keeps it too. */
  const load = useCallback(() => {
    control.current?.abort()
    const abort = new AbortController()
    control.current = abort
    setReloading(true)
    readAgreed(api, {}, abort.signal)
      .then((value) => {
        if (abort.signal.aborted) return
        setRead({ status: 'ready', value })
        setChosen((current) => chosenIn(value, current))
      })
      .catch(() => !abort.signal.aborted && setRead((current) => (current.status === 'ready' ? current : { status: 'failed' })))
      .finally(() => !abort.signal.aborted && setReloading(false))
  }, [api])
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
  useLiveBus({ onChange: (change) => change.type === AGREED_EVENT && later(), onReconnect: later })

  /** One act of a customer's grid: its answered sheet in place; a stale or vanished cell reads everything again. */
  const onAct = useCallback(
    async (sheet: AgreedSheet, act: AgreedAct): Promise<AgreedAnswer> => {
      try {
        const answer = await runOfficeAct(api, sheet, act)
        setRead((current) => (current.status === 'ready' ? { status: 'ready', value: withSheet(current.value, answer.sheet) } : current))
        return { ok: true, count: answer.count }
      } catch (error) {
        const why = refusalWhyOf(error, act.kind)
        if (why === 'stale' || why === 'gone') load()
        return { ok: false, why }
      }
    },
    [api, load],
  )

  const value = read.status === 'ready' ? read.value : null
  const sheets = value ? shownSheets(value, chosen) : []
  const prefix = companyPrefix(session.company?.code ?? '')
  return (
    <>
      <PageHead title={value ? t('page.title', { year: value.year }) : t('page.titleNoYear')} />
      <div className="fw-agr-page">
        {value && value.customers.length > 0 && <CustomerChips customers={value.customers} chosen={chosen} onChoose={setChosen} />}
        <AgreedNote door="office" pricesHref={`${prefix}${PRICES_BY_CUSTOMER_PATH}`} />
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
                {t('page.retry.office')}
              </Button>
            }
          />
        )}
        {value && value.sheets.length === 0 && <EmptyState title={t('page.empty')} />}
        {sheets.map((sheet) => (
          <AgreedGrid key={sheet.party.id} door="office" sheet={sheet} may={may} reloading={reloading} onAct={(act) => onAct(sheet, act)} />
        ))}
      </div>
    </>
  )
}

/**
 * The page head in the shell's band row (the design's title "Agreed prices 2027", the area as its meta): the page claims the row while it
 * is on screen, as a record band does (shell/office/band-slot); where the shell has no band row it draws nothing (the shell's crumbs say
 * the page's name).
 */
function PageHead({ title }: { title: string }) {
  const slot = useBandSlot()
  const shell = useT('shell')
  useLayoutEffect(() => slot.claim(), [slot.claim])
  if (!slot.element) return null
  return createPortal(<DetailHeader dense title={title} meta={shell('nav.finance.area')} status={slot.status} />, slot.element)
}
