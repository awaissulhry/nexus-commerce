'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Spinner } from '@nexus/ui/primitives'
import { Banner, EmptyState } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useT } from '../../../lib/i18n/provider'
import { useLiveBus } from '../../../shell/live/use-live'
import { AgreedGrid } from '../../../lib/agreed-grid/view/AgreedGrid'
import { AgreedNote } from '../../../lib/agreed-grid/view/AgreedNote'
import { CustomerChips } from '../../../lib/agreed-grid/view/CustomerChips'
import { PricesShut } from '../../../lib/agreed-grid/view/PricesShut'
import { NS, refusalWhyOf, type AgreedAct, type AgreedAnswer, type AgreedMay } from '../../../lib/agreed-grid/model'
import type { AgreedSheet } from '../../../lib/agreed-grid/schema'
import { readAgreed, runOfficeAct, type OfficeAgreedRead } from './api'
import { FinancePageHead } from './FinancePageHead'
import { AGREED_EVENT, PRICES_BY_CUSTOMER_PATH, chosenIn, headYear, keepAdded, officeDoorOf, shownSheets, withKept, withSheet, type KeptRows } from './model'

/**
 * owr-s4-3 step 3.2 — Finance › Agreed prices (design § 5e; prototype sheet.js `priceListPage('office')`, office.js:113): the page head
 * "Agreed prices 2027" (the year of the read) in the shell's band row, the customer chips ("All customers" + one per customer), the note
 * with "Prices by customer", then ONE agreed grid card per customer shown. Only a person with the price right opens it (pricelists.view
 * AND the price grain; the nav row's gate is BASE's `ALSO_NEEDS`): anybody else gets the shut page and NOTHING is read. Writes need
 * pricelists.manage too (else the grid reads only). Reads again on `agreed_price.changed` (coalesced) and after a stale write.
 * owr-s4-10 (A7): before a read gives the year (the shut page, the first read) the title says the day's year (lead 68 § 7.6).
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
        <FinancePageHead title={t('page.title', { year: new Date().getFullYear() })} />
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
  const [kept, setKept] = useState<KeptRows>({}) // gh-s4 (AP-3)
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
        if (act.kind === 'rowAdd') setKept((current) => keepAdded(current, sheet, answer.sheet)) // gh-s4 (AP-3)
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
  const sheets = value ? shownSheets(value, chosen).map((sheet) => withKept(sheet, kept)) : []
  const prefix = companyPrefix(session.company?.code ?? '')
  return (
    <>
      <FinancePageHead title={t('page.title', { year: value ? headYear(value, sheets) : new Date().getFullYear() })} />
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
        {value?.truncated && <Banner tone="warning" title={t('page.truncated', { count: value.customers.length })} /> /* gh-s4 (glitch hunt AP-8) */}
        {sheets.map((sheet) => (
          <AgreedGrid key={sheet.party.id} door="office" sheet={sheet} may={may} reloading={reloading} onAct={(act) => onAct(sheet, act)} />
        ))}
      </div>
    </>
  )
}
