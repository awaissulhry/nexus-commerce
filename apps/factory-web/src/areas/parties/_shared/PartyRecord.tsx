'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { companyPrefix, sellsAbroad } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { isDesigner } from '../../../lib/session/designer' // the designer's wall
import { WithMessages } from '../../../record-panels/i18n'
import { RecordCustomFields } from '../../../record-panels/custom-fields/RecordCustomFields' // B-TH-280
// ---- B-TH-260: the party's thread docked beside every tab (RecordFrame; Activity's tools in its "⋯"), its band's Projects (n) ----
import { OfficeRecordThread } from '../../_shared/record-thread/OfficeRecordThread'
import {
  addAddress,
  addContact,
  addTaxIdentity,
  checkVies,
  getParty,
  listPurchaseOrdersOf,
  moveParty,
  projectCounts,
  setDefaultAddresses,
  updateAddress,
  updateContact,
  updateParty,
  updateTaxIdentity,
  viesHistory,
  type Party,
  type PartyMove,
  type PurchaseOrderRow,
  type QuoteRow,
  type SalesOrderRow,
  type ViesCheck,
} from './api'
import { partyEvent, useLive } from './hooks'
import { olderRead } from '../../../lib/records/older-read' // fx-11: a read older than the record held is dropped
import {
  addressBody,
  addressDraftOf,
  contactBody,
  failed,
  identitiesOf,
  identityBody,
  loaded,
  loading,
  partyName,
  partyTabOf,
  threadOnArrival,
  anchorOnArrival, // F-SA-271
  recordTabs, // F-SA-271
  partyPatch,
  problemKey,
  refusedFields,
  SIDES,
  type AddressDraft,
  type ContactDraft,
  type DealFilter,
  type IdentityDraft,
  type Loaded,
  type Notice,
  type PartyDraft,
  type PartyRecordModel,
  type RecordDialog,
  type Side,
} from './model'
import { PartyRecordView, type OverviewSlot, type PartyRecordActions, type SupplierDepth } from './view/PartyRecordView'

/**
 * The record container of both sides (`/w/<company>/sales/customers/<id>` SCR-033, `/w/<company>/purchasing/
 * suppliers/<id>` SCR-057; B-TH-260: on RecordFrame, every old `?tab=` mapped, the party's thread docked, "Projects (n)" read with
 * threads.read): reads the party (`GET /parties/:id`), its VIES history on Terms & requirements, and beside it the
 * customer's quotes and orders or the supplier's purchase orders when the person may read them (money only with its
 * grain: the API leaves the fields out). Every write sends the version read (COL-078): a 409 reads the record again and
 * says someone else changed it. The live stream reads the record again on its party's events; while a dialog or the
 * supplier's form holds unsaved work, a banner offers the reload instead (our edits are kept).
 */
/** A side's own Tax & terms card (Customers: Commercial terms, B-W2a-49): drawn with the party read, and how to read it again. */
export type TermsSlot = (party: Party, reload: () => void) => ReactNode
/** B-W2a-69: a supplier's Items & prices tab (Purchasing's Approved sources), drawn with the party read. */
export type ItemsSlot = (party: Party, reload: () => void) => ReactNode
/** B-W2b-180: the Portal access tab of both sides (areas/sales/customers/portal), drawn with the party read. */
export type PortalSlot = (party: Party) => ReactNode
/** B-W2b-172: a supplier's Questionnaire tab (areas/purchasing/suppliers/questionnaire), drawn with the party read. */
export type QuestionnaireSlot = (party: Party) => ReactNode
/** B-W2b-334: a supplier's W2b parts (areas/purchasing/suppliers/depth), drawn with the party read, and how to read it again. */
export type DepthSlot = (party: Party, reload: () => void) => SupplierDepth

export function PartyRecord({ side, partyId, items, portal, questionnaire, depth }: { side: Side; partyId: string; items?: ItemsSlot; portal?: PortalSlot; questionnaire?: QuestionnaireSlot; depth?: DepthSlot }) {
  return (
    <WithMessages namespaces={['parties']}>
      <PartyRecordContainer side={side} partyId={partyId} items={items} portal={portal} questionnaire={questionnaire} depth={depth} />
    </WithMessages>
  )
}

/** F-SA-270: the supplier's record (the customer's draws its own view: areas/sales/customers/record/CustomerRecord.tsx). */
function PartyRecordContainer({ side, partyId, items, portal, questionnaire, depth }: { side: Side; partyId: string; items?: ItemsSlot; portal?: PortalSlot; questionnaire?: QuestionnaireSlot; depth?: DepthSlot }) {
  const record = usePartyRecord(side, partyId, { items, portal, questionnaire, depth })
  return <PartyRecordView model={record.model} actions={record.actions} thread={record.thread} fields={record.fields} items={record.items} portal={record.portal} questionnaire={record.questionnaire} depth={record.depth} />
}

/** F-SA-270: what a side gives the record — each drawn with the party read (and how to read it again). */
export interface PartySlots {
  readonly terms?: TermsSlot | undefined
  readonly items?: ItemsSlot | undefined
  readonly overview?: OverviewSlot | undefined
  readonly portal?: PortalSlot | undefined
  readonly questionnaire?: QuestionnaireSlot | undefined
  readonly depth?: DepthSlot | undefined
}

/**
 * F-SA-270 (sales page plan N5; 11-customer-page §1): the record's reads, writes, live stream and docked thread — the body of the
 * container both sides had, moved here as it was (same code): the supplier's record draws PartyRecordView with it, the customer's
 * CustomerRecordView. Returns the view's props.
 */
export function usePartyRecord(side: Side, partyId: string, slots: PartySlots = {}) {
  const { terms, items, overview, portal, questionnaire, depth } = slots
  const config = SIDES[side]
  const api = useOfficeApi()
  const session = useOfficeSession()
  const params = useSearchParams()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const can = {
    view: held.has('parties.view'),
    manage: held.has('parties.manage'),
    block: held.has('parties.block'),
    vies: held.has('parties.vies'),
    quotes: held.has('quotes.view'),
    orders: held.has('orders.view'),
    purchaseOrders: held.has('purchasing.view'),
    price: held.has('money.price'),
    cost: held.has('money.cost'),
    threads: held.has('threads.read') && !isDesigner(held), // the designer's wall: a customer's general conversation is closed to a designer
    partners: !!portal && held.has('partners.view'), // B-W2b-180
    questionnaire: !!questionnaire && held.has('purchasing.questionnaire.view'), // B-W2b-172
    depth: !!depth, // B-W2b-334
    bank: !!depth && held.has('purchasing.bank.view'), // B-W2b-334
    // B-TH-260: the band's Projects (n) (threads.read reads projects) and Start a project (projects.manage).
    projects: held.has('threads.read'),
    projectsManage: held.has('projects.manage'),
    // F-SA-271: the customer's tabs and band (Quotes & incoming, Money, New order, Add task, Work orders of <customer>).
    inquiries: held.has('sales.inquiries.view'),
    // owr-s2-10c (look round 2 Batch F; prototype rec.js custTabsOf `...(seesMoney() ? [['money', 'Money', null]] : [])`, core.js:462
    // seesMoney = the person who sees prices): the Money tab — and every door to it — for a reader of the price grain only. Sales (no grain;
    // receivables.view + sales.credit.view) and Read-only had it with words and no amount; the design gives Sam none. Owner and Finance keep it.
    money: held.has('money.price'),
    ordersManage: held.has('orders.manage'),
    tasks: held.has('tasks.manage'),
    workorders: held.has('workorders.view'),
  }
  const prefix = companyPrefix(session.company?.code ?? '')
  // B-TH-260 (R-8): an old `?tab=` lands on its tab today (a customer's Documents: the overview with the thread shown).
  const asked = params?.get('tab') ?? null
  const tab = partyTabOf(side, asked, recordTabs(config, can)) // F-SA-271: no tab asked: the first the reader sees
  const [party, setParty] = useState<Party | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [changedAt, setChangedAt] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(params?.get('vies') === 'failed' ? { key: 'vies.afterCreateFailed', tone: 'warning' } : params?.get('vies') === 'refused' ? { key: 'vies.afterCreateRefused', tone: 'warning' } : null)
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [refused, setRefused] = useState<readonly string[]>([])
  const [history, setHistory] = useState<Loaded<ViesCheck>>(loading())
  // F-CO-202 (customer Overview co-w2 W2.2; 13-backend §1.3; S11, S12): the customer's 200 newest quotes are no longer read — no part of
  // the page reads them (the Overview and the Quotes tab's badge read the page's ONE count read); the model keeps its shape.
  const [quotes] = useState<Loaded<QuoteRow>>(loading())
  // F-CM-304 (customer MONEY tab, cm-w3 W3.4; 13-backend §1.3, §5.10): nor are the customer's 200 newest orders — no part of the page
  // reads them (the Money tab reads the open orders' money and its own lazy reads); the model keeps its shape.
  const [orders] = useState<Loaded<SalesOrderRow>>(loading())
  const [purchaseOrders, setPurchaseOrders] = useState<Loaded<PurchaseOrderRow>>(loading())
  const [viesRunning, setViesRunning] = useState(false)
  const [saving, setSaving] = useState<string | null>(null)
  const [deals, setDeals] = useState<DealFilter>('open')
  const dirty = useRef(false)

  const load = useCallback(async () => {
    if (!can.view) return
    try {
      const next = await getParty(api, partyId)
      // fx-11 (end check): a live re-read that left before a write and answered after it never puts the party as it was back
      // (olderRead): the next write would send that version and be refused as changed (409).
      setParty((held) => (olderRead(held, next) ? held : next))
      setProblem(null)
      setChangedAt(null)
      setAsOf(new Date().toISOString())
    } catch (error) {
      setProblem(problemKey(error))
    }
  }, [api, can.view, partyId])

  const loadBeside = useCallback(async () => {
    if (!can.view) return
    const reads: Array<Promise<void>> = []
    if (side === 'suppliers' && can.purchaseOrders)
      reads.push(
        listPurchaseOrdersOf(api, partyId).then(
          (answer) => setPurchaseOrders(loaded(answer.rows, answer.more)),
          (error: unknown) => setPurchaseOrders(failed(problemKey(error))),
        ),
      )
    await Promise.all(reads)
  }, [api, can.purchaseOrders, can.view, partyId, side])

  const loadHistory = useCallback(async () => {
    try {
      const answer = await viesHistory(api, partyId)
      setHistory({ ...loaded(answer.checks, answer.nextCursor !== null), next: answer.nextCursor }) // F-CT-513 (Z7): the cursor is kept
    } catch (error) {
      setHistory(failed(problemKey(error)))
    }
  }, [api, partyId])
  // F-CT-513 (customer Terms & requirements, ct-w2 W2.2; Z7): "Show 50 more" — the next page by the server's cursor, after the ones read.
  const moreHistory = async () => {
    if (!history.next) return
    try {
      const answer = await viesHistory(api, partyId, history.next)
      setHistory((current) => ({ ...loaded([...(current.items ?? []), ...answer.checks], answer.nextCursor !== null), next: answer.nextCursor }))
    } catch (error) {
      setHistory((current) => ({ ...current, problem: problemKey(error) }))
    }
  }

  useEffect(() => {
    void load()
    void loadBeside()
  }, [load, loadBeside])
  useEffect(() => {
    if (tab === 'terms' && can.view) void loadHistory() // B-TH-260: Tax & terms is part of Terms & requirements
  }, [tab, can.view, loadHistory])

  // ---- B-TH-260 (B-TH-070): "Projects (n)" in the band — this party's projects the reader may see (open, all); null: not read.
  const [projects, setProjects] = useState<{ open: number; all: number } | null>(null)
  useEffect(() => {
    setProjects(null)
    if (!can.view || !can.projects) return
    const controller = new AbortController()
    projectCounts(api, partyId, controller.signal)
      .then(setProjects)
      .catch(() => setProjects(null))
    return () => controller.abort()
  }, [api, partyId, can.view, can.projects])
  // ---- end B-TH-260

  const live = useLive(
    (change) => {
      const event = partyEvent(change)
      if (!event || event.partyId !== partyId) return
      if (dialog || dirty.current) void (change.own || setChangedAt(new Date().toISOString()))
      else {
        void load()
        if (change.type === 'party.vies_checked' && tab === 'terms') void loadHistory()
      }
    },
    () => {
      void load()
      void loadBeside()
    },
  )

  const closeDialog = () => {
    setDialog(null)
    setDialogProblem(null)
    setRefused([])
  }

  /** One write: the record it answers replaces ours; a 409 reads it again; the dialog shows a refusal at its fields. */
  const write = async (work: () => Promise<Party>, done: string, keepDialog = false): Promise<boolean> => {
    setBusy(true)
    setDialogProblem(null)
    setRefused([])
    try {
      setParty(await work())
      setAsOf(new Date().toISOString())
      setNotice({ key: done, tone: 'success', params: { name: party ? partyName(party) : '' } })
      if (!keepDialog) closeDialog()
      return true
    } catch (error) {
      const key = problemKey(error)
      if (dialog) {
        setDialogProblem(key)
        setRefused(refusedFields(error))
      } else setNotice({ key, tone: key === 'problem.conflict' ? 'warning' : 'danger' })
      if (isApiError(error) && error.kind === 'conflict') void load()
      return false
    } finally {
      setBusy(false)
    }
  }

  const move = (kind: PartyMove, reason?: string) =>
    party ? write(() => moveParty(api, party.id, kind, { version: party.version, ...(reason ? { reason } : {}) }), `done.${kind}`) : Promise.resolve(false)

  const onCheckVies = async () => {
    if (!party) return
    setViesRunning(true)
    setNotice({ key: 'vies.checkingOne', tone: 'info', params: { name: partyName(party) } })
    try {
      const answer = await checkVies(api, party.id, party.companyId === null && session.company ? { companyId: session.company.id } : {})
      setParty(answer.party)
      setAsOf(new Date().toISOString())
      setNotice({
        key: `vies.done.${answer.check.result}`,
        tone: answer.check.result === 'VALID' ? 'success' : answer.check.result === 'INVALID' ? 'danger' : 'warning',
        params: { name: partyName(answer.party) },
      })
      if (tab === 'terms') void loadHistory()
    } catch (error) {
      setNotice({ key: isApiError(error) && error.kind === 'conflict' ? 'vies.refused' : problemKey(error), tone: 'danger' })
    } finally {
      setViesRunning(false)
    }
  }

  const onSaveAddress = (draft: AddressDraft, addressId?: string) => {
    if (!party) return
    if (!addressId) {
      void write(() => addAddress(api, party.id, { ...addressBody(draft), isDefaultBillTo: draft.isDefaultBillTo, isDefaultShipTo: draft.isDefaultShipTo }), 'done.addressAdded')
      return
    }
    const address = party.addresses.find((item) => item.id === addressId)
    if (!address) return
    const before = addressBody(addressDraftOf(address))
    const after = addressBody(draft)
    const changed = Object.fromEntries(Object.entries(after).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(before[field as keyof typeof before])))
    if (Object.keys(changed).length === 0) return closeDialog()
    void write(() => updateAddress(api, party.id, addressId, { ...changed, version: address.version }), 'done.addressSaved')
  }

  const onSaveContact = (draft: ContactDraft, contactId?: string) => {
    if (!party) return
    if (!contactId) {
      void write(() => addContact(api, party.id, contactBody(draft)), 'done.contactAdded')
      return
    }
    const contact = party.contacts.find((item) => item.id === contactId)
    if (!contact) return
    void write(() => updateContact(api, party.id, contactId, { ...contactBody(draft), version: contact.version }), 'done.contactSaved')
  }

  const onSaveIdentity = (draft: IdentityDraft, mode: 'new' | 'correct') => {
    if (!party) return
    const { current } = identitiesOf(party)
    if (mode === 'correct' && current) void write(() => updateTaxIdentity(api, party.id, current.id, { ...identityBody(draft, false), version: current.version }), 'done.identityCorrected')
    else void write(() => addTaxIdentity(api, party.id, identityBody(draft, true)), 'done.identityAdded')
  }

  const onSaveParty = async (before: PartyDraft, after: PartyDraft): Promise<boolean> => {
    if (!party) return false
    const patch = partyPatch(before, after)
    if (Object.keys(patch).length === 0) {
      closeDialog()
      return true
    }
    const ok = await write(() => updateParty(api, party.id, { ...patch, version: party.version }), 'done.saved')
    if (ok) dirty.current = false
    return ok
  }

  // ---- B-TH-260: the party's thread docked beside every tab (its Head holds Activity's doors, R-ACT; its Files view the old Documents
  // tab's files), with threads.read. Brand wall (W03, W04, W08, W20, W21, W25,
  // W34, W35, W36): the party's own thread — "Reply to <this party>" only, files of this party only; the same Party thread as the
  // other side's page when a party is both customer and supplier.
  const name = party ? partyName(party) : ''
  const record = party ? { type: config.recordType, id: party.id, companyId: party.companyId, siteId: null } : null
  const thread =
    party && record && can.threads ? (
      <OfficeRecordThread docked record={record} title={`${name} · ${party.code}`} recordLabel={party.code} party={{ id: party.id, name }} partyRole={side === 'customers' ? 'customer' : 'supplier'} />
    ) : null
  // ---- end B-TH-260
  // ---- B-TH-280: the party's custom fields (one set for both sides) at the end of the Overview, as the old panels drew them above theirs.
  const fields = party && tab === 'overview' ? <RecordCustomFields record={{ type: config.recordType, id: party.id }} title={name} /> : null
  // ---- end B-TH-280

  return {
    model: {
      side,
      prefix,
      tab,
      party,
      problem,
      can,
      asOf,
      live,
      changedAt,
      busy,
      notice,
      dialog,
      dialogProblem,
      refused,
      // B-TH-260
      personId: session.user.id,
      projects,
      threadOnArrival: threadOnArrival(side, asked),
      anchorOnArrival: anchorOnArrival(side, asked), // F-SA-271
      history,
      quotes,
      orders,
      purchaseOrders,
      viesRunning,
      saving,
      deals,
      plainTax: sellsAbroad(session.company),
    } satisfies PartyRecordModel,
    thread,
    fields /* B-TH-280 */,
    terms: party && terms ? terms(party, () => void load()) : null,
    items: party && items ? items(party, () => void load()) : null,
    portal: party && portal && tab === 'portal' ? portal(party) : null,
    questionnaire: party && questionnaire && tab === 'documents' ? questionnaire(party) : null /* B-TH-260: Documents & questionnaire */,
    depth: party && depth ? depth(party, () => void load()) : undefined,
    overview,
    // F-SA-270: the party read, and how to read it again (the customer view's own reads beside it).
    party,
    reload: () => void load(),
    moreHistory: () => void moreHistory(), // F-CT-513: the VIES checks' next page (Terms & requirements)
    retryHistory: () => void loadHistory(), // ct-fx3 G-W08: the VIES checks read again after it failed (Terms' Try again)
    actions: {
      onRetry: () => {
        setProblem(null)
        setParty(null)
        void load()
        void loadBeside()
      },
      onReload: () => {
        dirty.current = false
        closeDialog()
        void load()
      },
      onDialog: (next) => (next ? setDialog(next) : closeDialog()),
      onDismissNotice: () => setNotice(null),
      onSaveParty,
      onDirty: (value) => {
        dirty.current = value
      },
      onActivate: () => void move('activate'),
      onBlock: (reason) => void move('block', reason),
      onUnblock: () => void move('unblock'),
      onArchive: () => void move('archive'),
      onReactivate: () => void move('reactivate'),
      onCheckVies: () => void onCheckVies(),
      onSaveAddress,
      onAddressStatus: (addressId, status) => {
        const address = party?.addresses.find((item) => item.id === addressId)
        if (party && address) void write(() => updateAddress(api, party.id, addressId, { version: address.version, status }), status === 'ARCHIVED' ? 'done.addressArchived' : 'done.addressRestored')
      },
      onRegistered: (addressId) => {
        const address = party?.addresses.find((item) => item.id === addressId)
        if (!party || !address) return
        setSaving(`registered:${addressId}`)
        void write(() => updateAddress(api, party.id, addressId, { version: address.version, kinds: [...new Set(['REGISTERED' as const, ...address.kinds])] }), 'done.registered', true).finally(() => setSaving(null))
      },
      onDefault: (which, addressId) => {
        if (!party) return
        const current = party.addresses.find((address) => (which === 'billTo' ? address.isDefaultBillTo : address.isDefaultShipTo))
        setSaving(`${which}:${addressId ?? current?.id ?? ''}`)
        void write(
          () => setDefaultAddresses(api, party.id, { version: party.version, ...(which === 'billTo' ? { billToAddressId: addressId } : { shipToAddressId: addressId }) }),
          'done.defaultSaved',
          true,
        ).finally(() => setSaving(null))
      },
      onSaveContact,
      onContactStatus: (contactId, status) => {
        const contact = party?.contacts.find((item) => item.id === contactId)
        if (party && contact) void write(() => updateContact(api, party.id, contactId, { version: contact.version, status }), status === 'ARCHIVED' ? 'done.contactArchived' : 'done.contactRestored')
      },
      onReceivesOrders: (contactId, on) => {
        const contact = party?.contacts.find((item) => item.id === contactId)
        if (!party || !contact) return
        setSaving(`orders:${contactId}`)
        const roles = on ? [...new Set([...contact.roles, 'ORDERS' as const])] : contact.roles.filter((role) => role !== 'ORDERS')
        void write(() => updateContact(api, party.id, contactId, { version: contact.version, roles }), on ? 'done.receivesPos' : 'done.noLongerPos', true).finally(() => setSaving(null))
      },
      onSaveIdentity,
      onDeals: setDeals,
      onCopyCode: () => {
        if (!party) return
        void navigator.clipboard?.writeText(party.code).then(
          () => setNotice({ key: 'record.copied', tone: 'success', params: { code: party.code } }),
          () => setNotice({ key: 'record.copyFailed', tone: 'warning', params: { code: party.code } }),
        )
      },
    } satisfies PartyRecordActions,
  }
}
