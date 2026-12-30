'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Check, Lock, Plus, Users, X } from 'lucide-react'
import { Button, Tag } from '@nexus/ui/primitives'
import { Banner, useNarrow } from '@nexus/ui/components'
import {
  GridFooterSpacer,
  GridFooterStrip,
  GridSelectionActions,
  GridCard,
  GridDensityProvider,
  GridToolbar,
  SelectionLabel,
  gridGeometry,
  groupToneClasses,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type ICellRendererParams,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../../lib/i18n/grid-parts'
import { NexusGrid } from '#table'
import { PEOPLE_BY_CUSTOMER_FILTERS } from '@nexus/factory-domain/views/filters/lists/people'
import { WithMessages } from '../../../record-panels/i18n'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useT } from '../../../lib/i18n/provider'
import { Modal } from '../../../lib/i18n/ds-parts'
import type { Translate } from '../../../lib/i18n/messages'
import { MONEY_REACHES_FURTHER } from '@nexus/factory-domain/auth/roles/money-reach'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import { ListFilterBar, NoRowsWithFilters } from '../../../list-frame/filters/ListFilterBar'
import { listFilter, rowChoices, termOfAddress } from '../../../list-frame/filters/model'
import { OpenContacts } from '../../../lib/designer-contact/OpenContacts'
import { PageRefused } from '../../../list-frame/ListRefused' // gh-b-34 (VS9)
import { readByCustomer, setEveryCustomer, setExtra, setGiven, type ByCustomer, type ExtraRight, type PoolCustomer, type PoolPerson } from './api'
import { NS, bulkStepOf, byCustomerReads, customerLetterOf, customerWidthOf, givenKey, givenSetOf, hasExtra, headHeightOf, nextGiven, rightsLineOf, roleChipOf, shownUnder, withEvery, withExtra, withTick, workRightOf } from './model'
import './people-by-customer.css'

/**
 * owb-of4 steps 3–4, re-faced in owb-of-lm1 (LOOK MATCH, prototype chat.js peoplePage) — People › People by customer: the note, a
 * NexusGrid "Factory people for each customer" of office people × customers ("✓ Works for it" / "+ Add" per cell, the picture as
 * letters, the role as a tag), bulk over the selected people (Give to every customer · Take out for every customer…, asks first), and
 * the card "Extra rights — your yes for one person" (a button per right). Read only without `may.write` (only the owner and admin
 * write it). On a phone the same grid scrolls sideways, as the prototype's. The grid card (GridCard) is as tall as its rows; the page scrolls.
 */
export function PeopleByCustomerPage() {
  return (
    <WithMessages namespaces={[NS, 'lists']}>
      <Page />
    </WithMessages>
  )
}

// gh-b-34 (glitch hunt V05-P05#3, VS9): `refused` — the role may not see the page (no roles.assign, or the read answered 403): ONE refusal.
type Read = { readonly status: 'loading' } | { readonly status: 'ready'; readonly value: ByCustomer } | { readonly status: 'failed'; readonly words: string } | { readonly status: 'refused' }

interface PoolContext {
  readonly read: ByCustomer
  readonly given: ReadonlySet<string>
  readonly busy: ReadonlySet<string>
  readonly t: Translate
  readonly onTick: (partyId: string, userId: string) => void
  readonly onExtra: (userId: string, right: ExtraRight, on: boolean) => void
}

type CellParams = ICellRendererParams<PoolPerson, unknown, PoolContext>

function refusalOf(error: unknown, t: Translate): string {
  if (isApiError(error)) {
    // This page gives a right over every customer: it does not fit beside money for some.
    if (error.issues.some((issue) => issuePath(issue).endsWith(`/${MONEY_REACHES_FURTHER.code}`))) return t('refused.moneyFurther')
    if (error.kind === 'forbidden') return t('refused.forbidden')
    if (error.kind === 'conflict') return t('refused.stale')
    if (error.kind === 'not_found') return t('refused.gone')
    if (error.kind === 'unavailable') return t('refused.offline')
  }
  return t('refused.failed')
}

function Page() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(NS)
  const lists = useT('lists')
  const [read, setRead] = useState<Read>({ status: 'loading' })
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const [picked, setSelected] = useState<readonly string[]>([])
  const router = useRouter()
  const pathname = usePathname()
  const term = termOfAddress(useSearchParams())
  const [asking, setAsking] = useState<readonly string[] | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning' | 'danger'; words: string } | null>(null)
  const apiRef = useRef<GridApi<PoolPerson> | null>(null)
  const readRef = useRef<ByCustomer | null>(null)
  readRef.current = read.status === 'ready' ? read.value : null

  // gh-b-12: without roles.assign the page says so at once and asks nothing (the read answered 403).
  const reads = byCustomerReads(session.permissions)
  const load = useCallback(() => {
    if (reads === 'held') {
      setRead({ status: 'refused' })
      return () => undefined
    }
    const control = new AbortController()
    readByCustomer(api, control.signal)
      .then((value) => !control.signal.aborted && setRead({ status: 'ready', value }))
      .catch((error: unknown) => !control.signal.aborted && setRead(isApiError(error) && error.kind === 'forbidden' ? { status: 'refused' } : { status: 'failed', words: refusalOf(error, t) }))
    return () => control.abort()
  }, [api, t, reads])
  useEffect(() => load(), [load])

  const mark = (key: string, on: boolean) => setBusy((current) => {
    const next = new Set(current)
    if (on) next.add(key)
    else next.delete(key)
    return next
  })

  const onTick = useCallback(
    async (partyId: string, userId: string) => {
      const now = readRef.current
      if (!now || !now.may.write) return
      const isGiven = nextGiven(givenSetOf(now.given), partyId, userId)
      const key = givenKey(partyId, userId)
      mark(key, true)
      try {
        const answer = await setGiven(api, partyId, userId, isGiven)
        setRead((current) => (current.status === 'ready' ? { status: 'ready', value: withTick(current.value, partyId, userId, isGiven, answer.given) } : current))
      } catch (error) {
        setNotice({ tone: 'danger', words: refusalOf(error, t) })
      } finally {
        mark(key, false)
      }
    },
    [api, t],
  )
  const onExtra = useCallback(
    async (userId: string, right: ExtraRight, on: boolean) => {
      const now = readRef.current
      if (!now || !now.may.write) return
      const key = `extra:${userId}:${right}`
      mark(key, true)
      try {
        const answer = await setExtra(api, userId, right, on)
        setRead((current) => (current.status === 'ready' ? { status: 'ready', value: withExtra(current.value, answer) } : current))
      } catch (error) {
        setNotice({ tone: 'danger', words: refusalOf(error, t) })
      } finally {
        mark(key, false)
      }
    },
    [api, t],
  )
  const runEvery = useCallback(
    async (userIds: readonly string[], isGiven: boolean) => {
      let done = 0
      let refused = 0
      for (const userId of userIds) {
        try {
          const answer = await setEveryCustomer(api, userId, isGiven)
          setRead((current) => (current.status === 'ready' ? { status: 'ready', value: withEvery(current.value, userId, isGiven, answer.given) } : current))
          done++
        } catch {
          refused++
        }
      }
      const words = [t(isGiven ? 'bulk.gaveDone' : 'bulk.tookDone', { count: done }), ...(refused > 0 ? [t('bulk.refused', { count: refused })] : [])].join(' · ')
      setNotice({ tone: refused > 0 ? 'warning' : 'success', words })
      setAsking(null)
    },
    [api, t],
  )
  const onBulk = (act: 'give' | 'takeOut') => {
    const now = readRef.current
    if (!now) return
    const step = bulkStepOf(act, selected, now.given, now.may.write)
    if (step.kind === 'run') void runEvery(step.userIds, step.given)
    else if (step.kind === 'ask') setAsking(step.userIds)
  }

  const value = read.status === 'ready' ? read.value : null
  // N33: the grid's filter bar: which people, and which customers' columns. A person it hides is not in a bulk act.
  const shown = useMemo(() => (value ? shownUnder(value, term) : null), [value, term])
  const selected = useMemo(() => picked.filter((userId) => shown?.people.some((person) => person.userId === userId)), [picked, shown])
  const bar = listFilter(PEOPLE_BY_CUSTOMER_FILTERS, {
    term,
    onTerm: (next) => router.replace(next ? `${pathname}?${new URLSearchParams({ f: next }).toString()}` : pathname, { scroll: false }),
    words: { work: (kind) => t(kind === 'OTHER' ? 'filter.OTHER' : `role.${kind}`) },
    labels: { work: t('filter.work'), nobody: t('filter.nobody') },
    own: { customer: rowChoices(value?.customers ?? [], (customer) => ({ value: customer.partyId, label: `${customer.name} · ${customer.code}` })) },
    drawn: true,
  })
  const context = useMemo<PoolContext | null>(() => (value ? { read: value, given: givenSetOf(value.given), busy, t, onTick: (partyId, userId) => void onTick(partyId, userId), onExtra: (userId, right, on) => void onExtra(userId, right, on) } : null), [value, busy, t, onTick, onExtra])
  useEffect(() => {
    const grid = apiRef.current
    if (!grid || grid.isDestroyed() || !context) return
    grid.setGridOption('context', context)
    grid.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  const customers = shown?.customers ?? []
  const customersRef = useRef(customers)
  customersRef.current = customers
  const phone = useNarrow()
  // The columns follow the customers' ids (a tick does not draw them again); their words come with `t`.
  const customersKey = customers.map((customer) => customer.partyId).join(',')
  const columnDefs = useMemo(() => {
    const customers = customersRef.current
    // owr-s2-10b step 4 (M-20 leftover; prototype chat.js peoplePage): the role as the design's black chip — the work (Sales · Designer)
    // for a person given to customers, else the role's own words.
    const person: ColDef<PoolPerson> = { colId: 'person', headerName: t('col.person'), pinned: 'left', lockPinned: true, ...(phone ? { width: PERSON_PHONE, minWidth: PERSON_PHONE, cellClass: 'fw-pbc-narrow' } : { width: 264, minWidth: 200 }), valueGetter: (params) => params.data?.name ?? '', cellRenderer: PersonCell, cellRendererParams: { roleOf: (entry: PoolPerson) => roleChipOf(entry, t) } }
    const ticks: Array<ColDef<PoolPerson>> = customers.map((customer) => ({
      colId: `party:${customer.partyId}`,
      headerName: customer.name,
      headerTooltip: `${customer.name} · ${customer.code}`,
      flex: 1, // owb-of-lm11: the customers share the width (no empty band on the right)
      minWidth: phone ? CUSTOMER_PHONE : customerWidthOf(customer.name),
      valueGetter: (params) => (params.data && readRef.current ? (givenSetOf(readRef.current.given).has(givenKey(customer.partyId, params.data.userId)) ? 'yes' : '') : ''),
      cellRenderer: TickCell,
      cellRendererParams: { customer },
      // owr-s2-10b step 4 (M-20 leftover): the customer's round letter before its name, as the design's column heads.
      headerComponentParams: { innerHeaderComponent: CustomerHead },
    }))
    const bands: Array<ColGroupDef<PoolPerson>> = [
      { groupId: 'who', headerName: t('group.person'), headerClass: groupToneClasses('slate'), children: [person] },
      { groupId: 'customers', headerName: t('group.customers'), headerClass: groupToneClasses('blue'), children: ticks },
    ]
    return bands
  }, [customersKey, t, phone])

  const rowSelection = useMemo(() => ({ mode: 'multiRow', checkboxes: true, headerCheckbox: false, enableClickSelection: false }) as const, [])
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: lists('selectAll'), pinned: 'left' as const }), [lists])
  const onGridReady = useCallback((event: GridReadyEvent<PoolPerson>) => {
    apiRef.current = event.api
  }, [])
  const onSelectionChanged = useCallback(() => {
    const grid = apiRef.current
    if (grid) setSelected(grid.getSelectedRows().map((row) => row.userId))
  }, [])
  const getRowId = useCallback((params: { data: PoolPerson }) => params.data.userId, [])
  const keys = useMemo(() => [{ keys: ['↑', '↓', '←', '→'], does: t('keys.arrows') }, { keys: ['Space'], does: t('keys.tick') }, { keys: ['⇧', 'click'], does: t('keys.range') }], [t])

  const write = value?.may.write ?? false
  const bulkBar =
    write && selected.length > 0 ? (
      <GridSelectionActions>
        <span className="fw-pbc-selcount">{t('bulk.selected', { count: selected.length })}</span>
        <Button size="sm" variant="primary" onClick={() => onBulk('give')}>
          <Check size={14} aria-hidden /> <SelectionLabel>{t('bulk.give')}</SelectionLabel>
        </Button>
        <Button size="sm" onClick={() => onBulk('takeOut')}>
          <X size={14} aria-hidden /> <SelectionLabel>{t('bulk.takeOut')}</SelectionLabel>
        </Button>
        <Button size="sm" variant="link" onClick={() => { apiRef.current?.deselectAll(); setSelected([]) }}>
          {t('bulk.clear')}
        </Button>
      </GridSelectionActions>
    ) : null

  // gh-b-34 (glitch hunt V05-P05#3, VS9): the page is only read here, so a role without the right gets "You cannot see this page" ONCE —
  // not the red "Only the owner and an admin change this." with a Try again that cannot help.
  if (read.status === 'refused') {
    return (
      <div className="fw-pbc">
        <PageRefused />
      </div>
    )
  }

  return (
    <div className="fw-pbc">
      {/* owb-of-lm1 (LOOK MATCH, prototype chat.js peoplePage): the note, the grid card, then the card of the extra rights. */}
      {/* owr-s2-10c (M-20, look round 2 Batch F; prototype chat.js:236 `.note.info`): the note is ONE paragraph — its first sentence bold, the
          rest after it on the same line (not a title over a second line). */}
      <Banner
        tone="info"
        icon={<Users size={18} aria-hidden />}
        title={
          <span className="fw-pbc-note">
            <b>{t('intro.title')}</b> <span className="fw-pbc-note-rest">{t('intro.body')}</span>
          </span>
        }
      />
      {value && !write && <p className="fw-pbc-quiet"><Lock size={12} aria-hidden /> {t('readOnly')}</p>}
      {notice && <Banner tone={notice.tone} title={notice.words} action={<Button size="sm" variant="quiet" onClick={() => setNotice(null)}>{t('dismiss')}</Button>} />}
      {read.status === 'failed' && <Banner tone="danger" title={read.words} action={<Button size="sm" onClick={() => { setRead({ status: 'loading' }); load() }}>{t('retry')}</Button>} />}
      {read.status === 'loading' && <p className="fw-pbc-quiet">{t('reading')}</p>}

      {/* owb-of-lm1 (LOOK MATCH, prototype peoplePage): the grid on every size — on a phone it scrolls sideways, as the prototype's. */}
      {value && <ListFilterBar filter={bar} />}
      {shown && context && (
        <GridDensityProvider value="compact">
          <GridCard
            toolbar={
              <GridToolbar
                count={<span className="fw-pbc-strong">{t('sheetTitle')}</span>}
                right={
                  <span className="fw-pbc-quiet">
                    <Lock size={12} aria-hidden /> {t('floorNote')}
                  </span>
                }
              >
                {bulkBar}
              </GridToolbar>
            }
            footer={
              <GridFooterStrip>
                <span>{t('count', { people: shown.people.length, customers: shown.customers.length })}</span>
                <GridFooterSpacer />
                <span className="fw-pbc-quiet">{t('foot')}</span>
                <GridFooterSpacer />
                <ListKeysInfo keys={keys} />
              </GridFooterStrip>
            }
          >
            <NexusGrid<PoolPerson>
              domLayout="autoHeight"
              rows="media"
              rowHeight={phone ? ROW_PHONE : undefined}
              headerHeight={headHeightOf(customers.map((customer) => customer.name), phone)}
              rowData={shown.people as PoolPerson[]}
              columnDefs={columnDefs}
              defaultColDef={{ sortable: false, resizable: true, suppressMovable: true, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true }}
              getRowId={getRowId}
              rowSelection={write ? rowSelection : undefined}
              selectionColumnDef={selectionColumnDef}
              context={context}
              emptyState={term ? <NoRowsWithFilters filter={bar} /> : <span>{t('empty')}</span>}
              onGridReady={onGridReady}
              onSelectionChanged={onSelectionChanged}
            />
          </GridCard>
        </GridDensityProvider>
      )}

      {value && value.people.length > 0 && <ExtraRights read={value} write={write} busy={busy} t={t} onExtra={(userId, right, on) => void onExtra(userId, right, on)} />}

      {/* The designer's wall: every designer who has a contact with a customer now, with "Stop all…". */}
      {value && <OpenContacts api={api} />}

      {asking && value && (
        // owr-s2-14: the factory Modal (lib/i18n/ds-parts) with the design's head tile — `prototype/js/app.js:65` poolout
        // askModal('users', 'red', 'Take out for every customer?') (lucide Users, red).
        // owr-s2-24 (look W-14g; `prototype/js/ui.js:280` askModal): the design's window — 520 wide (`.modal.paymodal`, owr-b-18's
        // `width`), "Take out for every customer?" with the names under it, ONE sentence as the body, Cancel · the danger "✕ Take out".
        <Modal
          open
          size="sm"
          width={520}
          icon={Users}
          tone="red"
          onClose={() => setAsking(null)}
          title={t('ask.title')}
          subtitle={value.people.filter((person) => asking.includes(person.userId)).map((person) => person.name).join(', ')}
          footer={
            <>
              <Button onClick={() => setAsking(null)}>{t('cancel')}</Button>
              <Button variant="danger" onClick={() => void runEvery(asking, false)}>
                <X size={14} aria-hidden /> {t('ask.go')}
              </Button>
            </>
          }
        >
          <p className="fw-pbc-muted">{t('ask.body')}</p>
        </Modal>
      )}
    </div>
  )
}

/**
 * The person stays beside the ticks on a phone too: the grid lets a pinned column go when it leaves no room for another, and then one gave a person to a customer without
 * seeing whom. 43 (the tick) + 150 leave room for one customer on the narrowest phone. The name has two lines there, the role stands under it.
 */
const PERSON_PHONE = 150
/** One customer beside the person on the narrowest phone, also one with a very long word. */
const CUSTOMER_PHONE = 140
/** Two lines of a name and the role under them. */
const ROW_PHONE = 64

function PersonCell(params: CellParams & { readonly roleOf?: (person: PoolPerson) => string }) {
  const person = params.data
  if (!person) return null
  return (
    <span className="fw-pbc-person">
      <PeoplePicture source={{ name: person.name }} size="sm" nameBeside />
      <span className="fw-pbc-strong fw-pbc-ell">{person.name}</span>
      <Tag className="fw-pbc-role">{params.roleOf ? params.roleOf(person) : person.roleWords}</Tag>
    </span>
  )
}

/** owr-s2-10b step 4 (M-20 leftover): a customer column's head — its round letter (decorative: the name says it), then the name. */
function CustomerHead({ displayName }: { displayName?: string }) {
  const name = displayName ?? ''
  return (
    <span className="fw-pbc-head" title={name}>
      <span className="fw-pbc-head-l" aria-hidden="true">
        {customerLetterOf(name)}
      </span>
      <span className="fw-pbc-ell">{name}</span>
    </span>
  )
}

/**
 * owb-of-lm1 (LOOK MATCH, prototype chat.js peoplePage) — "Extra rights — your yes for one person": one row per person (letters, name,
 * what the person may do now in one line) and a button per extra right: "+ Allow production" to give it, "✓ Allow production" (green)
 * when given — a press takes it back. Read only without `may.write` (the buttons hold).
 */
function ExtraRights({ read, write, busy, t, onExtra }: { read: ByCustomer; write: boolean; busy: ReadonlySet<string>; t: Translate; onExtra: (userId: string, right: ExtraRight, on: boolean) => void }) {
  return (
    <section className="fw-pbc-rights" aria-label={t('rights.title')}>
      <header className="fw-pbc-rights-head">
        <h2 className="fw-pbc-rights-title">{t('rights.title')}</h2>
        <span className="fw-pbc-muted">{t('rights.sub')}</span>
      </header>
      {/* owr-s2-10 (M-20; prototype chat.js peoplePage): a row per person whose work serves customers, ONE button each — a designer
          "Allow production" (production AND the print), sales "May pack and send shipments"; pressed, it says what the person may. */}
      <ul className="fw-pbc-rights-list">
        {read.people.flatMap((person) => {
          const work = workRightOf(person)
          if (!work) return []
          const held = work.rights.some((right) => busy.has(`extra:${person.userId}:${right}`))
          return [
            <li key={person.userId} className="fw-pbc-right">
              <PeoplePicture source={{ name: person.name }} size="md" nameBeside />
              <span className="fw-pbc-who">
                <span className="fw-pbc-strong">{person.name}</span>
                <span className="fw-pbc-muted">{rightsLineOf(person, t)}</span>
              </span>
              <span className="fw-pbc-right-acts">
                <Button
                  size="sm"
                  active={work.on}
                  tone="success"
                  aria-pressed={work.on}
                  title={t(`work.${work.kind}.hint`)}
                  heldReason={!write ? t('readOnly') : held ? t('reading') : null}
                  onClick={() => {
                    for (const right of work.rights) if (hasExtra(person, right) === work.on) onExtra(person.userId, right, !work.on)
                  }}
                >
                  {work.on ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />} {t(work.on ? `work.${work.kind}.on` : `work.${work.kind}.off`)}
                </Button>
              </span>
            </li>,
          ]
        })}
      </ul>
    </section>
  )
}

function TickCell(params: CellParams & { readonly customer: PoolCustomer }) {
  const person = params.data
  const ctx = params.context
  if (!person || !ctx) return null
  const key = givenKey(params.customer.partyId, person.userId)
  const on = ctx.given.has(key)
  // owb-of-lm1 (LOOK MATCH, prototype peoplePage): "✓ Works for it" (green) or "+ Add"; a press gives or takes out.
  return (
    <span className="fw-pbc-tick">
      <Button
        size="xs"
        active={on}
        tone="success"
        aria-pressed={on}
        aria-label={ctx.t(on ? 'tick.on' : 'tick.off', { name: person.name, customer: params.customer.name })}
        heldReason={!ctx.read.may.write ? ctx.t('readOnly') : ctx.busy.has(key) ? ctx.t('reading') : null}
        onClick={() => ctx.onTick(params.customer.partyId, person.userId)}
      >
        {on ? <Check size={14} aria-hidden /> : <Plus size={14} aria-hidden />} {ctx.t(on ? 'tick.given' : 'tick.add')}
      </Button>
    </span>
  )
}
