'use client'

import { useEffect, useState, type KeyboardEvent } from 'react'
import { Search, UserPlus, Users } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { Banner, KeyValue } from '@nexus/ui/components'
import { Modal } from '../../../../../../lib/i18n/ds-parts'
import { useOfficeApi } from '../../../../../../lib/session/context'
import { useT } from '../../../../../../lib/i18n/provider'
import { useNewCustomer } from '../../../../customers/new-brand/use-new-customer'
import { findCustomers, type PartyRow } from '../../../../quotes/api'
import type { SheetColumnId } from '../../../../../../lib/orders-sheet/model'
import { NS } from '../map'
import { chosenStartOf, onlyOf, readChosenCustomer, searches, startOrderOf, type ChosenCustomer } from '../new-order'
import { refusalWordsOf } from '../use-office-sheet'

/**
 * owb-of3 step 3 (L2) — the "New order" row in the office: pick the customer, then today's office start (`POST /sales/order-requests`,
 * ONE customer and the subject typed in the row, if any) makes the draft; the sheet reads again. PR-25: the words say where it is — under
 * Drafts (the All tab keeps no draft: factory-domain orders-sheet SHEET_LIFE_KEEPS). Nothing else is asked here (the draft page holds the rest).
 * owr-s2-14: the factory Modal (lib/i18n/ds-parts) with the design's head tile — the design types the customer in the row
 * (`prototype/js/sheet.js:198`, no window); the ONE head rule `ui.js:282` M_ICON /customer/ = users, blue (lucide Users).
 * FR-11 (fix round 2026-12-21, R2 #6): a door that names its customer (`party`: a customer's page, the draft start) opens the window with
 * that customer chosen — read only (../new-order.ts), shown with "Start the order" (one press makes the draft) and "Pick another customer".
 * A customer that cannot be read (not reached, gone) is said, and the search is as before. Never a write on open: a reload makes no draft.
 */
export function PickCustomerWindow({ seed, party = null, product, onStarted, companyId, onClose, onDone }: { seed: { readonly column: SheetColumnId; readonly value: string }; party?: string | null; product?: string | undefined; onStarted?: ((id: string) => void) | undefined; companyId: string; onClose: () => void; onDone: (words: string, tone: 'success', made: string) => void }) {
  const api = useOfficeApi()
  const t = useT(NS)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<readonly PartyRow[] | null>(null)
  /** The words `found` answers: Enter takes the one customer of the words that stand there now, never of the ones before. */
  const [foundFor, setFoundFor] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [chosen, setChosen] = useState<ChosenCustomer>(() => chosenStartOf(party))
  const searching = searches(chosen)

  // FR-11: the door's customer, read once (a GET: nothing is made here).
  useEffect(() => {
    if (!party) return
    const control = new AbortController()
    readChosenCustomer(api, party, control.signal).then((read) => read && !control.signal.aborted && setChosen(read))
    return () => control.abort()
  }, [api, party])

  useEffect(() => {
    if (!searching) return
    const control = new AbortController()
    const timer = setTimeout(() => {
      findCustomers(api, q, companyId || null, control.signal)
        .then((rows) => {
          if (control.signal.aborted) return
          setFound(rows)
          setFoundFor(q)
        })
        .catch((error: unknown) => !control.signal.aborted && setProblem(refusalWordsOf(error, t)))
    }, 250)
    return () => {
      clearTimeout(timer)
      control.abort()
    }
  }, [api, q, companyId, t, searching])

  // A new customer calls: made in their own window, then chosen here; "Start the order" is the press that makes the draft.
  const newcomer = useNewCustomer(companyId || null, {
    made: (customer) => {
      setChosen({ state: 'reading' })
      void readChosenCustomer(api, customer.id, new AbortController().signal).then((read) => read && setChosen(read))
    },
    takenBack: (id) => setChosen((now) => (now.state === 'found' && now.party.id === id ? { state: 'none' } : now)),
  })
  const start = async (customer: PartyRow) => {
    setBusy(true)
    setProblem(null)
    try {
      const subject = seed.column === 'what' && seed.value.trim() ? seed.value.trim() : undefined
      const id = await startOrderOf(api, { companyId, partyId: customer.id, ...(subject ? { subject } : {}) }, product)
      // The person goes on in the order itself: what they order is still to say. Only who typed its first words in a row of this sheet stays in the sheet.
      if (onStarted && (product || seed.value.trim() === '')) return onStarted(id)
      onDone(t('office.pick.started', { customer: customer.tradeName ?? customer.legalName }), 'success', id)
    } catch (error) {
      setProblem(refusalWordsOf(error, t))
      setBusy(false)
    }
  }

  // Typed, one customer left: Enter takes it. Several: the person picks. A key that is held down answers nothing.
  const onEnter = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.repeat || event.nativeEvent.isComposing || busy) return
    const only = onlyOf(found, foundFor, q)
    if (!only) return
    event.preventDefault()
    void start(only)
  }

  const footer =
    chosen.state === 'found' ? (
      <>
        <Button variant="quiet" disabled={busy} onClick={() => setChosen({ state: 'none' })}>
          {t('office.pick.another')}
        </Button>
        <Button onClick={onClose}>{t('office.cancel')}</Button>
        <Button variant="primary" disabled={busy} onClick={() => void start(chosen.party)}>
          {t('office.pick.start')}
        </Button>
      </>
    ) : (
      <Button onClick={onClose}>{t('office.cancel')}</Button>
    )

  return (
    <>
    {newcomer.window}
    <Modal open={!newcomer.isBusy} onClose={onClose} size="md" icon={Users} tone="blue" title={t('office.pick.title')} subtitle={seed.column === 'what' && seed.value ? t('office.pick.withSubject', { subject: seed.value }) : t('office.pick.subtitle')} footer={footer}>
      {problem && <Banner tone="danger" title={problem} />}
      {chosen.state === 'reading' ? (
        <p className="fw-osp-muted">{t('office.reading')}</p>
      ) : chosen.state === 'found' ? (
        <KeyValue columns={1} items={[{ label: t('office.pick.chosen'), value: chosen.party.tradeName ?? chosen.party.legalName, hint: chosen.party.code }]} />
      ) : (
        <>
          {chosen.state === 'unread' && <Banner tone="warning" title={t('office.pick.notRead')} />}
          <Input autoFocus value={q} onChange={(event) => setQ(event.target.value)} onKeyDown={onEnter} leadingIcon={<Search size={14} aria-hidden />} placeholder={t('office.pick.search')} aria-label={t('office.pick.search')} />
          {found === null ? (
            <p className="fw-osp-muted">{t('office.reading')}</p>
          ) : (
            <>
            {found.length === 0 ? <p className="fw-osp-muted" role="status">{t(newcomer.open ? (q.trim() === '' ? 'office.pick.noneYet' : 'office.pick.none') : 'office.pick.noneAsk')}</p> : null}
            <ul className="fw-osp-pick">
              {found.map((row) => (
                <li key={row.id}>
                  <button type="button" className="fw-osp-pick-row" disabled={busy} onClick={() => void start(row)}>
                    <span className="fw-osp-strong">{row.tradeName ?? row.legalName}</span>
                    <span className="fw-osp-code">{row.code}</span>
                  </button>
                </li>
              ))}
              {newcomer.open && (q.trim() !== '' || found.length === 0) ? (
                <li>
                  <button type="button" className="fw-osp-pick-row" disabled={busy} onClick={() => newcomer.open?.(q.trim())}>
                    <span className="fw-osp-strong">
                      <UserPlus size={14} aria-hidden /> {q.trim() === '' ? t('office.pick.newFirst') : t('office.pick.new', { name: q.trim() })}
                    </span>
                  </button>
                </li>
              ) : null}
            </ul>
            </>
          )}
        </>
      )}
    </Modal>
    </>
  )
}
