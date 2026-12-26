'use client'

/**
 * Outbound › Carriers — one carrier's window (`?carrier=<code>&tab=<tab>`, board O31Carriers): the DS DetailModal,
 * centred on a desktop and a full-screen sheet on a phone. J / K walk the three carriers; Esc and Done give the focus
 * back to the carrier's card button.
 *
 *   header   name · its keys · status and mode tags                                   ▲ n of 3 ▼ · Close
 *   tabs     as drawn per carrier (carrierWindowModel BUILT_TABS): Sendcloud Connect · Accounts · Services · Sender ·
 *            Preferences · Pickups · Metrics · Webhook; Amazon Buy Shipping Connect · Preferences · Metrics; Manual
 *            Connect · Metrics
 *   Connect  Status · Mode · Keys · Checked · Last label; Test connection; held "Switch to test mode" (Coming later);
 *            Disconnect… (Sendcloud). Not connected: the keys to paste (Sendcloud) or Connect (Amazon Buy Shipping)
 *   Accounts the main account (the connection) and the secondary accounts: mode, the warehouses that use each, the last
 *            test, Test; "Add account" opens the New account card (name, mode label, the two keys)
 *   Services the services Sendcloud offers to Italy (read live), Sync services; the default service per channel and
 *            warehouse, "Add mapping" in a stacked modal
 *   Sender   per warehouse: the sender address in Sendcloud and the account that buys its labels (saved on change)
 *   Prefs    the switches the server reads, saved on press; the signature is stored only ("Saved, not used yet")
 *   Pickups  Sendcloud's pickups (When · Time · Warehouse · Status · Last · Cancel…), the Book a pickup card (Once or
 *            Every week), the real cancel with "Cancel in Nexus only" after a refusal (PickupsTab.tsx)
 *   Metrics  7 / 30 / 90 days, the kept or fresh numbers in six tiles, Refresh reads them fresh, By market (MetricsTab.tsx)
 *   Webhook  the address to paste in Sendcloud, the secret's end, the last update; "Make a new secret…"
 *   footer   Done
 *
 * Connect, Test, Disconnect, Save account, an account's Test, Sync services, Save mapping, Book pickup and a pickup's
 * cancel post with an Idempotency-Key (`sendCommand`), one key per press; a retry after an unknown answer re-uses it. The webhook secret's rotate does not: a receipt would keep the new secret in plain text, so the
 * confirm and the held button guard a double press instead. Typed keys are never shown back: the secret key is a
 * password field, and the form is emptied after a save (and when the tab closes).
 */
import { createElement, useCallback, useEffect, useId, useMemo, useState, type ComponentType } from 'react'
import { ArrowRight, Check, Key, Plus, RefreshCw } from 'lucide-react'
import { Banner, Card, EmptyState, Field, KeyValue, Modal } from '@/design-system/components'
import { GridCard, NexusGrid, numericColumn, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { DetailModal, GridToolbar, type DetailNav } from '@/design-system/patterns'
import { Button, InfoTip, Input, Pill, Select, Tag, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, commandKeyFor, keepsKey, sendCommand } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { moneyWords } from '../../../_lib/money'
import { outboundHref, outboundRoute } from '../../_lib/outboundRoutes'
import { MetricsTab } from './MetricsTab'
import { PickupsTab } from './PickupsTab'
import {
  ACCOUNTS_INTRO, ACCOUNT_MODE_HINT, ACCOUNT_MODE_OPTIONS, AMAZON_TEST_HELD, CHANNEL_OPTIONS, DISCONNECT_WORDS, EMPTY_ACCOUNT, EMPTY_MAPPING,
  MAPPINGS_NOTE, MAPPINGS_TITLE, MARKET_OPTIONS, NOT_CONNECTED_HELD, ROTATE_WORDS, SERVICES_TITLE, TEST_MODE_HELD,
  accountMapRows, accountRows, accountShown, accountTestNotice, loadMappingServices, mappingSaved, mappingServicesCountry,
  mappingServicesNote, reusedNotice, servicesForForm, addAccountNotice, carrierName, carrierTabs, connectNotice, connectView, disconnectNotice, isOn,
  keysWords, mappingHint, mappingNotice, mappingRows, newAccountBody, newAccountHeld, newMappingBody, newMappingHeld, preferenceRows,
  prefsHeld, rotateNotice, senderRows, serviceOptions, serviceRows, statusWords, syncNotice, testNotice, webhookView,
  type AccountMapRow, type AccountRow, type CarrierAccount, type CarrierCode, type CarrierPreferences, type CarrierTab, type CarriersAnswer, type Mapping,
  type MappingRow, type MappingServices, type NewAccount, type NewMapping, type Notice, type Option, type PreferenceKey, type SenderAddress, type SenderRow,
  type Service, type ServiceRow, type Warehouse,
} from './carrierWindowModel'
import s from './carriers.module.css'

const API = '/api/fulfillment/carriers'
/** A JSON POST; a body is always sent (Fastify answers 400 to a JSON content type with an empty body). */
const JSON_POST: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }

async function answerOf<T>(res: Response): Promise<T | null> {
  return (await res.json().catch(() => null)) as T | null
}

const get = (path: string) => fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })

/** The business's warehouses (own and shared), with the sender and the account each prints with. */
async function readWarehouses(): Promise<Warehouse[]> {
  const w = await get('/api/fulfillment/warehouses?shared=include')
  if (!w.ok) throw new Error((await answerOf<{ error?: string }>(w))?.error ?? `Nexus answered ${w.status}.`)
  return (await answerOf<{ items?: Warehouse[] }>(w))?.items ?? []
}

/** A list read that throws the API's own words. */
async function readItems<T>(path: string): Promise<T[]> {
  const res = await get(path)
  const body = await answerOf<{ items?: T[]; error?: string }>(res)
  if (!res.ok) throw new Error(body?.error ?? `Nexus answered ${res.status}.`)
  return body?.items ?? []
}

/** Drop a key whose command the re-read proved done: the next press is a new command. */
function dropKey(slot: CommandKey) {
  const key = slot.pending
  if (key) slot.settle(key, 200, null)
}

const unknownOutcome = (e: unknown, then: string): Notice =>
  ({ tone: 'danger', title: 'Outcome unknown', description: `${e instanceof Error ? e.message : 'No answer.'} ${then}` })

export interface CarrierWindowProps {
  code: CarrierCode | null
  tab: CarrierTab
  onTab: (tab: CarrierTab) => void
  answer: CarriersAnswer | null
  loading: boolean
  error: string | null
  onRetry: () => void
  onClose: () => void
  /** The list read again after a write; resolves when it answered. */
  reload: () => Promise<unknown>
  /** A disconnect closes the window and says so on the page. */
  onDisconnected: (notice: Notice) => void
  nav: DetailNav
  /** Why the writes are held (no permission); null when they may be pressed. */
  heldReason: string | null
  returnFocusTo: () => HTMLElement | null
}

// ── Connect ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function ConnectTab({ code, answer, heldReason, say, reload, askDisconnect }: {
  code: CarrierCode
  answer: CarriersAnswer | null
  heldReason: string | null
  say: (n: Notice | null) => void
  reload: () => Promise<unknown>
  askDisconnect: () => void
}) {
  const id = useId()
  const v = connectView(answer, code, Date.now())
  const on = isOn(answer, code)
  const [keys, setKeys] = useState({ publicKey: '', privateKey: '', integrationId: '' })
  const [busy, setBusy] = useState<'test' | 'connect' | null>(null)
  // One key per press of Test and of Connect: a lost answer sent again is the same press.
  const [testKey] = useState(() => new CommandKey())
  const [connectKey] = useState(() => new CommandKey())
  const name = carrierName(code)

  const test = async () => {
    if (busy) return
    setBusy('test')
    say(null)
    try {
      const { response, body } = await sendCommand<{ ok?: boolean; error?: string; reason?: string; dryRun?: boolean; env?: string }>(
        testKey, `${getBackendUrl()}${API}/${code}/test`, JSON_POST)
      say(keepsKey(response.status, body)
        ? { tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${response.status}. Check the status after the reload before you press Test connection again.` }
        : testNotice(name, response.ok, body))
      await reload()
    } catch (e) {
      say({ tone: 'danger', title: 'Outcome unknown', description: `${e instanceof Error ? e.message : 'No answer.'} Check the status after the reload before you press Test connection again.` })
    } finally {
      setBusy(null)
    }
  }

  const connect = async () => {
    if (busy) return
    setBusy('connect')
    say(null)
    try {
      const body = code === 'SENDCLOUD'
        ? { publicKey: keys.publicKey.trim(), privateKey: keys.privateKey.trim(), ...(keys.integrationId.trim() ? { integrationId: Number(keys.integrationId) } : {}) }
        : {}
      const sent = await sendCommand<{ error?: string }>(connectKey, `${getBackendUrl()}${API}/${code}/connect`, { ...JSON_POST, body: JSON.stringify(body) })
      if (keepsKey(sent.response.status, sent.body)) {
        say({ tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${sent.response.status}. Check the status after the reload before you press Connect again.` })
        return
      }
      say(connectNotice(code, sent.response.ok, sent.body))
      if (sent.response.ok) setKeys({ publicKey: '', privateKey: '', integrationId: '' })
      await reload()
    } catch (e) {
      say({ tone: 'danger', title: 'Outcome unknown', description: `${e instanceof Error ? e.message : 'No answer.'} Check the status after the reload before you press Connect again.` })
    } finally {
      setBusy(null)
    }
  }

  const missingKeys = code === 'SENDCLOUD' && (!keys.publicKey.trim() || !keys.privateKey.trim())
  const connectHeld = heldReason ?? (busy ? 'Connecting…' : missingKeys ? 'Paste the public key and the secret key first.' : null)
  const modeTag = v.mode ? <Tag tone={v.mode.label === 'Live' ? 'success' : v.mode.tone} title={v.mode.title}>{v.mode.label}</Tag> : '—'

  return (
    <div className={s.body}>
      <Card header="Connection" headingLevel={3}>
        <KeyValue
          columns={3}
          items={[
            { label: 'Status', value: <Tag tone={v.status.tone} title={v.status.title}>{v.status.label}</Tag> },
            { label: 'Mode', value: modeTag },
            { label: 'Keys', value: v.keys },
            { label: 'Checked', value: v.checked },
            // A manual carrier buys no label (the tracking number is typed in): no "Last label —" beside Metrics' count of
            // its parcels (audit r2 S6). Metrics counts its shipments.
            ...(code === 'MANUAL' ? [] : [{ label: 'Last label', value: v.lastLabel }]),
          ]}
        />
        {v.problem && <p className={`${s.p} ${s.problem}`}>Last check failed: {v.problem}</p>}
        {code !== 'MANUAL' && on && (
          <div className={`${s.row} ${s.rowTop}`}>
            <Button
              size="sm"
              onClick={() => void test()}
              heldReason={code === 'AMAZON_BUY_SHIPPING' ? AMAZON_TEST_HELD : heldReason ?? (busy === 'test' ? 'Checking…' : null)}
            >
              <Check size={13} aria-hidden /> Test connection
            </Button>
            <Button size="sm" heldReason={TEST_MODE_HELD}>Switch to test mode <Tag tone="neutral">Coming later</Tag></Button>
            {code === 'SENDCLOUD' && (
              <>
                <span className={s.grow} />
                <Button size="sm" variant="danger-outline" onClick={askDisconnect} heldReason={heldReason}>Disconnect…</Button>
              </>
            )}
          </div>
        )}
      </Card>
      {!on && code === 'SENDCLOUD' && (
        <Card header="Connect Sendcloud" headingLevel={3}>
          <div className={s.g3}>
            <Field label="Public key" htmlFor={`${id}-pub`}>
              <Input id={`${id}-pub`} value={keys.publicKey} autoComplete="off" spellCheck={false} placeholder="From Sendcloud › Integrations"
                onChange={(e) => setKeys((k) => ({ ...k, publicKey: e.target.value }))} />
            </Field>
            <Field label="Secret key" htmlFor={`${id}-sec`}>
              <Input id={`${id}-sec`} type="password" value={keys.privateKey} autoComplete="new-password" placeholder="Stored encrypted"
                onChange={(e) => setKeys((k) => ({ ...k, privateKey: e.target.value }))} />
            </Field>
            <Field label="Integration ID" htmlFor={`${id}-int`} hint="Optional">
              <Input id={`${id}-int`} inputMode="numeric" value={keys.integrationId} autoComplete="off"
                onChange={(e) => setKeys((k) => ({ ...k, integrationId: e.target.value.replace(/\D/g, '') }))} />
            </Field>
          </div>
          <div className={`${s.row} ${s.rowTop} ${s.end}`}>
            <Button size="sm" variant="primary" onClick={() => void connect()} heldReason={connectHeld}>
              Connect Sendcloud
            </Button>
          </div>
        </Card>
      )}
      {!on && code === 'AMAZON_BUY_SHIPPING' && (
        <div className={`${s.row} ${s.end}`}>
          <Button size="sm" variant="primary" onClick={() => void connect()} heldReason={heldReason ?? (busy ? 'Connecting…' : null)}>
            Connect Amazon Buy Shipping
          </Button>
        </div>
      )}
      {v.note && <p className={s.p}>{v.note}</p>}
    </div>
  )
}

// ── Accounts ─────────────────────────────────────────────────────────────────────────────────────────────────────────

interface AccountsContext {
  test: (row: AccountRow) => void
  testingId: string | null
  heldReason: string | null
}

function AccountNameCell({ data }: ICellRendererParams<AccountRow>) {
  if (!data) return null
  return <span className={s.cellName}><span className="nds-cell-strong">{data.name}</span>{data.main && <Tag tone="info">Main</Tag>}</span>
}

function AccountModeCell({ data }: ICellRendererParams<AccountRow>) {
  if (!data) return null
  if (!data.mode) return <>—</>
  // Board O31d: a mode Pill with its dot ("● Live" blue, "● Test" amber).
  const tone = data.mode.tone === 'warning' ? 'warning' : data.mode.tone === 'danger' ? 'danger' : 'info'
  return <Pill tone={tone} dot title={data.mode.title}>{data.mode.label}</Pill>
}

/** The warehouse (its code in mono, its name under it), or "—" / "No warehouse" for an account none uses. */
function AccountWarehouseCell({ data }: ICellRendererParams<AccountMapRow>) {
  if (!data) return null
  return (
    <div className="nds-cell-identity">
      <div className="nds-cell-identity-meta">
        <div className="nds-cell-title-row"><span className={s.mono}>{data.warehouse?.code ?? '—'}</span></div>
        <div className="nds-cell-sub"><span className="nds-cell-value-text">{data.warehouse ? data.warehouse.name : 'No warehouse'}</span></div>
      </div>
    </div>
  )
}

function AccountArrowCell() {
  return <span className={s.arrow} aria-label="uses"><ArrowRight size={13} aria-hidden /></span>
}

function AccountLastTestCell({ data }: ICellRendererParams<AccountRow>) {
  if (!data) return null
  return <span title={data.lastTestTitle ?? undefined}>{data.lastTest}</span>
}

function AccountTestCell({ data, context }: ICellRendererParams<AccountRow, unknown, AccountsContext>) {
  if (!data || !context) return null
  const held = context.heldReason ?? data.testHeld ?? (context.testingId === data.id ? 'Checking…' : context.testingId ? 'Another test is running.' : null)
  return <Button size="sm" aria-label={`Test ${data.name}`} onClick={() => context.test(data)} heldReason={held}>Test</Button>
}

// Board O31d: Warehouse → Account · Mode · Last test · Action.
const ACCOUNT_COLUMNS: ColDef<AccountMapRow>[] = [
  { colId: 'warehouse', headerName: 'Warehouse', cellRenderer: AccountWarehouseCell, minWidth: 200, flex: 1.3 },
  { colId: 'arrow', headerName: '', cellRenderer: AccountArrowCell, width: 44, minWidth: 44, resizable: false },
  { colId: 'name', headerName: 'Account', cellRenderer: AccountNameCell, minWidth: 200, flex: 1.1 },
  { colId: 'mode', headerName: 'Mode', cellRenderer: AccountModeCell, minWidth: 100, flex: 0.5 },
  { colId: 'lastTest', headerName: 'Last test', cellRenderer: AccountLastTestCell, minWidth: 150, flex: 0.8 },
  { colId: 'action', headerName: 'Action', cellRenderer: AccountTestCell, minWidth: 100, flex: 0.5 },
]
const ACCOUNT_ROW_ID = (p: { data: AccountMapRow }) => p.data.key

/** A phone card per row (audit V, L4: phone grids show cards): the account (Main) · its mode; the warehouse under it;
 *  Last test as a field; Test as the card's own button. */
function accountCardFields(context: AccountsContext) {
  // The grid's cells, given what the grid would give them (any: each cell names its own context type).
  const cell = (C: ComponentType<ICellRendererParams<AccountRow, any, any>>) => (row: AccountMapRow) =>
    createElement(C, { data: row, context } as unknown as ICellRendererParams<AccountRow, unknown, AccountsContext>)
  return {
    name: { role: 'title' as const, draw: cell(AccountNameCell) },
    mode: { role: 'aside' as const, draw: cell(AccountModeCell) },
    warehouse: {
      role: 'subtitle' as const,
      draw: (row: AccountMapRow) => (row.warehouse ? <><span className={s.mono}>{row.warehouse.code}</span>{row.warehouse.name ? ` · ${row.warehouse.name}` : ''}</> : 'No warehouse'),
    },
    arrow: { role: 'hidden' as const },
    lastTest: { draw: cell(AccountLastTestCell) },
    action: { role: 'footer' as const, draw: cell(AccountTestCell) },
  }
}

function AccountsTab({ answer, heldReason, say, reload }: {
  answer: CarriersAnswer; heldReason: string | null; say: (n: Notice | null) => void; reload: () => Promise<unknown>
}) {
  const connected = isOn(answer, 'SENDCLOUD')
  const phone = useCardList()
  const [data, setData] = useState<{ accounts: CarrierAccount[]; warehouses: Warehouse[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<NewAccount>(EMPTY_ACCOUNT)
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  // One key per Save account: a lost answer sent again with the same form is the same press (the API replays it).
  const [addKey] = useState(() => new CommandKey())

  // The key of a Save account whose outcome is unknown: the card is frozen until a re-read shows the account, so a
  // second press sends the same request (it runs once) and never other values under the same key.
  const [addPending, setAddPending] = useState(false)

  const read = useCallback(async () => {
    setError(null)
    try {
      const [accounts, warehouses] = await Promise.all([readItems<CarrierAccount>(`${API}/SENDCLOUD/accounts`), readWarehouses()])
      const next = { accounts, warehouses }
      setData(next)
      return next
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The accounts did not answer.')
      return null
    }
  }, [])
  useEffect(() => { void read() }, [read])

  const rows = useMemo(() => (data ? accountMapRows(accountRows(answer, data.accounts, data.warehouses, Date.now()), data.warehouses) : []), [answer, data])

  const test = useCallback((row: AccountRow) => {
    void (async () => {
      setTestingId(row.id)
      say(null)
      const url = row.main ? `${API}/SENDCLOUD/test` : `${API}/SENDCLOUD/accounts/${encodeURIComponent(row.id)}/test`
      const then = `Check ${row.name}'s last test after the reload before you press Test again.`
      try {
        const { response, body } = await sendCommand<{ ok?: boolean; error?: string; reason?: string; dryRun?: boolean; env?: string }>(
          commandKeyFor(`carrier-account-test:${row.id}`), `${getBackendUrl()}${url}`, JSON_POST)
        say(keepsKey(response.status, body)
          ? { tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${response.status}. ${then}` }
          : accountTestNotice(row.name, response.ok, body))
        await Promise.all([read(), row.main ? reload() : null])
      } catch (e) {
        say(unknownOutcome(e, then))
      } finally {
        setTestingId(null)
      }
    })()
  }, [read, reload, say])
  const context = useMemo<AccountsContext>(() => ({ test, testingId, heldReason }), [test, testingId, heldReason])
  const cardFields = useMemo(() => accountCardFields(context), [context])

  // Emptied after a save, a cancel, and once a re-read shows the account of an unknown outcome: the secret never stays.
  // Cancel also drops a pending key: the next card is other values, so it is a new command with a new key.
  const close = () => { setAdding(false); setForm(EMPTY_ACCOUNT); setAddPending(false); dropKey(addKey) }
  const frozen = addPending || saving
  const saveHeld = heldReason ?? (!connected ? NOT_CONNECTED_HELD : saving ? 'Saving…'
    : addPending ? null : newAccountHeld(form, data?.accounts ?? []))

  /** After an unknown outcome: re-read; the account there = saved (the form and its key are cleared). */
  const settleUnknown = async (notice: Notice) => {
    const next = await read()
    if (next && accountShown(form, next.accounts)) {
      dropKey(addKey)
      setAddPending(false)
      say(addAccountNotice(true, null))
      close()
      return
    }
    setAddPending(!!addKey.pending)
    say(notice)
  }

  const save = async () => {
    if (saveHeld) return
    setSaving(true)
    say(null)
    const then = 'Nexus read the accounts again and the account is not there yet. Press Save account again: it sends the same request, which runs once.'
    try {
      const sent = await sendCommand<{ error?: string }>(addKey, `${getBackendUrl()}${API}/SENDCLOUD/accounts`, { ...JSON_POST, body: JSON.stringify(newAccountBody(form)) })
      if (keepsKey(sent.response.status, sent.body)) {
        await settleUnknown({ tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${sent.response.status}. ${then}` })
        return
      }
      setAddPending(false)
      if (sent.conflict === 'reused') {
        say(reusedNotice('Save account', 'the accounts'))
        const next = await read()
        if (next && accountShown(form, next.accounts)) close()
        return
      }
      say(addAccountNotice(sent.response.ok, sent.body))
      if (sent.response.ok) close()
      await read()
    } catch (e) {
      await settleUnknown(unknownOutcome(e, then))
    } finally {
      setSaving(false)
    }
  }

  const addHeld = heldReason ?? (!connected ? NOT_CONNECTED_HELD : null)

  return (
    <div className={s.body}>
      {!connected && <Banner tone="warning" title="Sendcloud is not connected">The accounts print through its connection: connect it on the Connect tab first.</Banner>}
      {error ? (
        <Banner tone="danger" title="The accounts could not be read" action={<Button size="sm" onClick={() => void read()}>Try again</Button>}>{error}</Banner>
      ) : !data ? (
        <p className={s.p}>Reading…</p>
      ) : phone ? (
        <GridCardList<AccountMapRow>
          label="Accounts"
          rows={rows}
          rowId={(row) => row.key}
          columns={ACCOUNT_COLUMNS}
          fields={cardFields}
          count={<span className={s.row}>Warehouse → account <InfoTip tip={ACCOUNTS_INTRO} /></span>}
          tools={<Button size="sm" onClick={() => setAdding(true)} heldReason={addHeld ?? (adding ? 'The New account card is open below.' : null)}><Plus size={13} aria-hidden /> Add account</Button>}
        />
      ) : (
        <GridCard
          toolbar={(
            <GridToolbar
              count={<span className={s.row}>Warehouse → account <InfoTip tip={ACCOUNTS_INTRO} /></span>}
              right={<Button size="sm" onClick={() => setAdding(true)} heldReason={addHeld ?? (adding ? 'The New account card is open below.' : null)}><Plus size={13} aria-hidden /> Add account</Button>}
            />
          )}
        >
          <NexusGrid<AccountMapRow> plain rows="two-line" rowData={rows} columnDefs={ACCOUNT_COLUMNS} getRowId={ACCOUNT_ROW_ID} context={context} />
        </GridCard>
      )}
      {adding && (
        <Card header="New account" headingLevel={3}>
          <div className={s.g2}>
            {/* Add account turns held while the card is open, so the focus moves here instead of to the page. */}
            <Field label="Name">
              <Input autoFocus value={form.accountLabel} autoComplete="off" placeholder="e.g. Returns shelf" maxLength={80} readOnly={frozen}
                onChange={(e) => setForm((f) => ({ ...f, accountLabel: e.target.value }))} />
            </Field>
            <Field label="Mode" hint={ACCOUNT_MODE_HINT}>
              <Select value={form.mode} aria-disabled={frozen || undefined} onChange={(e) => { if (!frozen) setForm((f) => ({ ...f, mode: e.target.value })) }}>
                {ACCOUNT_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <Field label="Public key">
              <Input value={form.publicKey} autoComplete="off" spellCheck={false} placeholder="From Sendcloud › Integrations" readOnly={frozen}
                onChange={(e) => setForm((f) => ({ ...f, publicKey: e.target.value }))} />
            </Field>
            <Field label="Secret key">
              <Input type="password" value={form.privateKey} autoComplete="new-password" spellCheck={false} placeholder="Stored encrypted" readOnly={frozen}
                onChange={(e) => setForm((f) => ({ ...f, privateKey: e.target.value }))} />
            </Field>
          </div>
          <div className={`${s.row} ${s.rowTop12} ${s.end}`}>
            <Button size="sm" onClick={close} heldReason={saving ? 'Saving…' : null}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={() => void save()} heldReason={saveHeld}>Save account</Button>
          </div>
        </Card>
      )}
    </div>
  )
}

// ── Services ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const SERVICE_COLUMNS: ColDef<ServiceRow>[] = [
  { colId: 'carrier', headerName: 'Carrier', field: 'carrier', minWidth: 140, flex: 0.7 },
  { colId: 'name', headerName: 'Service', field: 'name', minWidth: 260, flex: 1.6, cellClass: 'nds-cell-strong', tooltipField: 'name' },
  {
    colId: 'price', headerName: 'Price to IT', field: 'price', minWidth: 120, flex: 0.6, ...numericColumn,
    headerTooltip: 'Sendcloud\'s price for a 1.5 kg parcel to Italy', valueFormatter: (p) => moneyWords(p.value ?? null),
  },
]
const SERVICE_ROW_ID = (p: { data: ServiceRow }) => p.data.id

const MAPPING_COLUMNS: ColDef<MappingRow>[] = [
  { colId: 'from', headerName: 'Orders from', field: 'ordersFrom', minWidth: 200, flex: 1 },
  { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouse', minWidth: 180, flex: 1 },
  { colId: 'service', headerName: 'Service', field: 'service', minWidth: 240, flex: 1.4, tooltipField: 'service' },
]
const MAPPING_ROW_ID = (p: { data: MappingRow }) => p.data.id

const frozenWords = (frozen: boolean) => (frozen ? 'The last Save mapping may have run: these values stay until Nexus has checked it.' : null)

/** A Field's select: the id and the hint's aria-describedby that Field hands its child go on to the native select. */
function OptionsSelect({ value, options, onChange, held = null, ...aria }: {
  value: string; options: Option[]; onChange: (v: string) => void; held?: string | null; id?: string; 'aria-describedby'?: string
}) {
  return (
    <Select {...aria} value={value} aria-disabled={held ? true : undefined} aria-description={held ?? undefined}
      onChange={(e) => { if (!held) onChange(e.target.value) }}>
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </Select>
  )
}

function ServicesTab({ answer, heldReason, say }: { answer: CarriersAnswer; heldReason: string | null; say: (n: Notice | null) => void }) {
  const connected = isOn(answer, 'SENDCLOUD')
  const [services, setServices] = useState<Service[] | null>(null)
  const [servicesError, setServicesError] = useState<string | null>(null)
  const [maps, setMaps] = useState<{ mappings: Mapping[]; warehouses: Warehouse[] } | null>(null)
  const [mapsError, setMapsError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [mapping, setMapping] = useState<NewMapping | null>(null)
  const [mapOpen, setMapOpen] = useState(false)
  const [savingMap, setSavingMap] = useState(false)
  // The services of the form's market (its country), read for the modal; a list of another market is never offered.
  const [modalRead, setModalRead] = useState<MappingServices | null>(null)
  const [modalReadError, setModalReadError] = useState<string | null>(null)
  // A Save mapping whose outcome is unknown: the form is frozen (same request, same key) until a re-read settles it.
  const [mapPending, setMapPending] = useState(false)
  const [checking, setChecking] = useState(false)
  const [syncKey] = useState(() => new CommandKey())
  const [mapKey] = useState(() => new CommandKey())

  const readServices = useCallback(async () => {
    setServicesError(null)
    // Without a connection the API refuses the read (400): it is asked only with one.
    if (!connected) { setServices(null); return }
    try {
      setServices(await readItems<Service>(`${API}/SENDCLOUD/services?toCountry=IT`))
    } catch (e) {
      setServicesError(e instanceof Error ? e.message : 'Sendcloud did not answer.')
    }
  }, [connected])
  const readMaps = useCallback(async () => {
    setMapsError(null)
    try {
      const [mappings, warehouses] = await Promise.all([readItems<Mapping>(`${API}/SENDCLOUD/mappings`), readWarehouses()])
      const next = { mappings, warehouses }
      setMaps(next)
      return next
    } catch (e) {
      setMapsError(e instanceof Error ? e.message : 'The mappings did not answer.')
      return null
    }
  }, [])
  const market = mapOpen && connected ? mapping?.marketplace ?? null : null
  useEffect(() => {
    if (!market) return
    let live = true
    setModalReadError(null)
    loadMappingServices(market, (path) => readItems<Service>(path))
      .then((read) => { if (live) setModalRead(read) })
      .catch((e) => { if (live) setModalReadError(e instanceof Error ? e.message : 'Sendcloud did not answer.') })
    return () => { live = false }
  }, [market])
  useEffect(() => { void readServices() }, [readServices])
  useEffect(() => { void readMaps() }, [readMaps])

  const sync = async () => {
    if (syncing) return
    setSyncing(true)
    say(null)
    const then = 'Look at the services after the reload before you press Sync services again.'
    try {
      const sent = await sendCommand<{ carriersScanned?: number; servicesSynced?: number; servicesDeactivated?: number; error?: string }>(
        syncKey, `${getBackendUrl()}${API}/SENDCLOUD/services/sync`, JSON_POST)
      say(keepsKey(sent.response.status, sent.body)
        ? { tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${sent.response.status}. ${then}` }
        : syncNotice(sent.response.ok, sent.body))
      await readServices()
    } catch (e) {
      say(unknownOutcome(e, then))
    } finally {
      setSyncing(false)
    }
  }

  const formServices = mapping ? servicesForForm(mapping, modalRead) : null
  const frozen = mapPending || savingMap || checking
  const mapHeld = mapping ? (heldReason ?? (savingMap ? 'Saving…' : checking ? 'Checking the mappings…'
    : modalReadError ? `The services for this market could not be read: ${modalReadError}`
      : !formServices ? `Reading Sendcloud's services for ${mappingServicesCountry(mapping.marketplace)}…`
        : newMappingHeld(mapping, formServices))) : null
  const closeMapping = () => {
    setMapOpen(false)
    // A form whose key is pending stays as it is (frozen) for the next Add mapping; any other form starts again.
    if (!mapPending) setMapping(null)
  }
  const finishMapping = () => { dropKey(mapKey); setMapPending(false); setMapOpen(false); setMapping(null) }

  /** After an unknown outcome: re-read; the mapping saved with the picked service = done, else the form stays frozen. */
  const settleUnknown = async (form: NewMapping, list: Service[], notice: Notice) => {
    setChecking(true)
    const next = await readMaps()
    setChecking(false)
    if (next && mappingSaved(form, next.mappings)) {
      say(mappingNotice(true, null, form, list, next.warehouses))
      finishMapping()
      return
    }
    setMapPending(!!mapKey.pending)
    say(notice)
  }

  const saveMapping = async () => {
    if (!mapping || mapHeld || !formServices) return
    const form = mapping
    const list = formServices
    setSavingMap(true)
    say(null)
    const then = 'Nexus read the mappings again and this one is not there yet. Press Save mapping again: it sends the same request, which runs once.'
    try {
      const sent = await sendCommand<{ error?: string }>(mapKey, `${getBackendUrl()}${API}/SENDCLOUD/mappings`, { ...JSON_POST, body: JSON.stringify(newMappingBody(form, list)) })
      if (keepsKey(sent.response.status, sent.body)) {
        await settleUnknown(form, list, { tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${sent.response.status}. ${then}` })
        return
      }
      setMapPending(false)
      if (sent.conflict === 'reused') {
        say(reusedNotice('Save mapping', 'the mappings'))
        await readMaps()
        return
      }
      say(mappingNotice(sent.response.ok, sent.body, form, list, maps?.warehouses ?? []))
      if (sent.response.ok) finishMapping()
      await readMaps()
    } catch (e) {
      await settleUnknown(form, list, unknownOutcome(e, then))
    } finally {
      setSavingMap(false)
    }
  }

  const sRows = useMemo(() => serviceRows(services ?? []), [services])
  const mRows = useMemo(() => (maps ? mappingRows(maps.mappings, maps.warehouses) : []), [maps])
  const warehouseOptions = useMemo<Option[]>(() => [
    { value: '', label: 'Any warehouse' },
    ...(maps?.warehouses ?? []).map((w) => ({ value: w.id, label: w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code })),
  ], [maps])
  const hint = mapping ? mappingHint(mapping, maps?.mappings ?? []) : null

  return (
    <div className={s.body}>
      {!connected && <Banner tone="warning" title="Sendcloud is not connected">Its services are read from its account: connect it on the Connect tab first.</Banner>}
      {servicesError && (
        <Banner tone="danger" title="Sendcloud's services could not be read" action={<Button size="sm" onClick={() => void readServices()}>Try again</Button>}>{servicesError}</Banner>
      )}
      <GridCard
        toolbar={(
          <GridToolbar
            count={SERVICES_TITLE}
            right={(
              <Button size="sm" onClick={() => void sync()} heldReason={heldReason ?? (!connected ? NOT_CONNECTED_HELD : syncing ? 'Syncing…' : null)}>
                <RefreshCw size={13} aria-hidden /> Sync services
              </Button>
            )}
          />
        )}
      >
        {/* An empty plain grid is one row high: its no-rows overlay would be cut, so the card says it instead. */}
        {services && !sRows.length ? (
          <EmptyState title="No services" description="Sendcloud offers no service to Italy for this parcel." />
        ) : !connected || servicesError ? (
          <EmptyState title="No services read" description={connected ? 'See the notice above.' : 'Connect Sendcloud to read its services.'} />
        ) : (
          <NexusGrid<ServiceRow> plain rowData={sRows} columnDefs={SERVICE_COLUMNS} getRowId={SERVICE_ROW_ID} loading={!services} />
        )}
      </GridCard>
      {mapsError ? (
        <Banner tone="danger" title="The mappings could not be read" action={<Button size="sm" onClick={() => void readMaps()}>Try again</Button>}>{mapsError}</Banner>
      ) : (
        <GridCard
          toolbar={(
            <GridToolbar
              count={MAPPINGS_TITLE}
              right={(
                <Button size="sm" onClick={() => { if (!mapPending) setMapping(EMPTY_MAPPING); setMapOpen(true) }}
                  heldReason={heldReason ?? (!connected ? NOT_CONNECTED_HELD : checking ? 'Checking the mappings…' : !maps ? 'Reading the mappings…' : null)}>
                  <Plus size={13} aria-hidden /> Add mapping
                </Button>
              )}
            />
          )}
        >
          {maps && !mRows.length ? (
            <EmptyState title="No mapping yet" description="Without one, the destination pick on the Preferences tab chooses the service." />
          ) : (
            <NexusGrid<MappingRow> plain rowData={mRows} columnDefs={MAPPING_COLUMNS} getRowId={MAPPING_ROW_ID} loading={!maps} />
          )}
        </GridCard>
      )}
      <p className={s.p}>{MAPPINGS_NOTE}</p>
      <Modal
        open={mapOpen && !!mapping}
        onClose={closeMapping}
        title="Add mapping"
        subtitle="The service these orders get when no shipping rule names one."
        size="md"
        closeHeld={savingMap || checking ? 'Saving…' : null}
        footer={(
          <>
            <Button onClick={closeMapping} heldReason={savingMap ? 'Saving…' : null}>Cancel</Button>
            <Button variant="primary" onClick={() => void saveMapping()} heldReason={mapHeld}>Save mapping</Button>
          </>
        )}
      >
        {mapping && (
          <div className={s.g2}>
            <Field label="Channel">
              <OptionsSelect value={mapping.channel} options={CHANNEL_OPTIONS} held={frozenWords(frozen)} onChange={(v) => setMapping((m) => (m ? { ...m, channel: v } : m))} />
            </Field>
            <Field label="Market">
              <OptionsSelect value={mapping.marketplace} options={MARKET_OPTIONS} held={frozenWords(frozen)}
                onChange={(v) => setMapping((m) => (m ? { ...m, marketplace: v, serviceId: '' } : m))} />
            </Field>
            <Field label="Warehouse" hint="Optional">
              <OptionsSelect value={mapping.warehouseId} options={warehouseOptions} held={frozenWords(frozen)} onChange={(v) => setMapping((m) => (m ? { ...m, warehouseId: v } : m))} />
            </Field>
            <Field label="Service" hint={mappingServicesNote(mapping.marketplace)}>
              <OptionsSelect value={mapping.serviceId} options={serviceOptions(formServices ?? [])} held={frozenWords(frozen)}
                onChange={(v) => setMapping((m) => (m ? { ...m, serviceId: v } : m))} />
            </Field>
            {hint && <p className={`${s.p} ${s.span2}`}>{hint}</p>}
          </div>
        )}
      </Modal>
    </div>
  )
}

// ── Sender ───────────────────────────────────────────────────────────────────────────────────────────────────────────

interface SenderContext {
  save: (row: SenderRow, field: 'sendcloudSenderId' | 'defaultCarrierAccountId', value: string) => void
  savingId: string | null
  heldReason: string | null
}

function OptionSelect({ label, value, options, onChange, held }: { label: string; value: string; options: Option[]; onChange: (v: string) => void; held: string | null }) {
  return (
    <Select size="sm" aria-label={label} value={value} aria-disabled={held ? true : undefined} aria-description={held ?? undefined}
      onChange={(e) => { if (!held) onChange(e.target.value) }}>
      {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </Select>
  )
}

function SenderCell({ data, context }: ICellRendererParams<SenderRow, unknown, SenderContext>) {
  if (!data || !context) return null
  return (
    <span className={s.cellSelect}>
      <OptionSelect label={`Sender for ${data.warehouse}`} value={data.sender} options={data.senderOptions}
        held={context.savingId === data.id ? 'Saving…' : context.heldReason} onChange={(v) => context.save(data, 'sendcloudSenderId', v)} />
    </span>
  )
}

function AccountCell({ data, context }: ICellRendererParams<SenderRow, unknown, SenderContext>) {
  if (!data || !context) return null
  return (
    <span className={s.cellSelect}>
      <OptionSelect label={`Account for ${data.warehouse}`} value={data.account} options={data.accountOptions}
        held={context.savingId === data.id ? 'Saving…' : context.heldReason} onChange={(v) => context.save(data, 'defaultCarrierAccountId', v)} />
    </span>
  )
}

const SENDER_COLUMNS: ColDef<SenderRow>[] = [
  { colId: 'warehouse', headerName: 'Warehouse', field: 'warehouse', minWidth: 220, flex: 1, cellClass: 'nds-cell-strong' },
  { colId: 'sender', headerName: 'Sender address in Sendcloud', cellRenderer: SenderCell, minWidth: 300, flex: 1.3 },
  { colId: 'account', headerName: 'Account', cellRenderer: AccountCell, minWidth: 220, flex: 1 },
]
const SENDER_ROW_ID = (p: { data: SenderRow }) => p.data.id

function SenderTab({ heldReason, connected, say }: { heldReason: string | null; connected: boolean; say: (n: Notice | null) => void }) {
  const [data, setData] = useState<{ warehouses: Warehouse[]; senders: SenderAddress[]; accounts: CarrierAccount[]; sendersError: string | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)

  const read = useCallback(async () => {
    setError(null)
    try {
      // Sendcloud's sender list is asked only with a connection: without one the API refuses it (400).
      const [warehouses, snd, acc] = await Promise.all([
        readWarehouses(), connected ? get(`${API}/SENDCLOUD/sender-addresses`) : null, get(`${API}/SENDCLOUD/accounts`),
      ])
      const sb = snd ? await answerOf<{ items?: SenderAddress[]; error?: string }>(snd) : null
      const ab = acc.ok ? await answerOf<{ items?: CarrierAccount[] }>(acc) : null
      setData({
        warehouses,
        senders: snd?.ok ? sb?.items ?? [] : [],
        accounts: ab?.items ?? [],
        sendersError: !snd ? 'Connect Sendcloud to pick its sender addresses.' : snd.ok ? null : sb?.error ?? `Nexus answered ${snd.status}.`,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The warehouses did not answer.')
    }
  }, [connected])
  useEffect(() => { void read() }, [read])

  const rows = useMemo(() => (data ? senderRows(data.warehouses, data.senders, data.accounts) : []), [data])
  const save = useCallback<SenderContext['save']>((row, field, value) => {
    void (async () => {
      setSavingId(row.id)
      say(null)
      try {
        const next = value === '' ? null : field === 'sendcloudSenderId' ? Number(value) : value
        const res = await fetch(`${getBackendUrl()}/api/fulfillment/warehouses/${encodeURIComponent(row.id)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: next }),
        })
        if (!res.ok) {
          say({ tone: 'danger', title: 'Not saved', description: (await answerOf<{ error?: string }>(res))?.error ?? `Nexus answered ${res.status}.` })
        } else {
          say({ tone: 'success', title: `${row.warehouse} saved`, description: field === 'sendcloudSenderId' ? 'Its next labels print this sender address.' : 'Its next labels are bought with this account.' })
        }
        await read()
      } catch (e) {
        say({ tone: 'danger', title: 'Not saved', description: e instanceof Error ? e.message : 'No answer.' })
      } finally {
        setSavingId(null)
      }
    })()
  }, [read, say])
  const context = useMemo<SenderContext>(() => ({ save, savingId, heldReason }), [save, savingId, heldReason])

  return (
    <div className={s.body}>
      <p className={s.p}>Per warehouse: the sender address printed on its labels, and the Sendcloud account that buys them. Empty = the Sendcloud default and the main account.</p>
      {!connected && <Banner tone="warning" title="Sendcloud is not connected">The sender addresses come from its account: connect it on the Connect tab first.</Banner>}
      {data?.sendersError && connected && <Banner tone="warning" title="Sendcloud's sender addresses could not be read">{data.sendersError}</Banner>}
      {error ? (
        <Banner tone="danger" title="The warehouses could not be read" action={<Button size="sm" onClick={() => void read()}>Try again</Button>}>{error}</Banner>
      ) : !data ? (
        <p className={s.p}>Reading…</p>
      ) : (
        <div className={s.grid}>
          <NexusGrid<SenderRow> plain rowData={rows} columnDefs={SENDER_COLUMNS} getRowId={SENDER_ROW_ID} context={context} />
        </div>
      )}
    </div>
  )
}

// ── Preferences ──────────────────────────────────────────────────────────────────────────────────────────────────────

function PrefsTab({ code, answer, heldReason, say, reload }: {
  code: CarrierCode; answer: CarriersAnswer | null; heldReason: string | null; say: (n: Notice | null) => void; reload: () => Promise<unknown>
}) {
  const row = answer?.items.find((r) => r.code === code) ?? null
  const [saved, setSaved] = useState<CarrierPreferences | null>(row?.preferences ?? null)
  const [saving, setSaving] = useState<PreferenceKey | null>(null)
  useEffect(() => { setSaved(row?.preferences ?? null) }, [row?.preferences])
  const held = heldReason ?? (row ? null : prefsHeld(code))

  const flip = async (key: PreferenceKey, next: boolean) => {
    if (saving) return
    setSaving(key)
    say(null)
    try {
      const res = await fetch(`${getBackendUrl()}${API}/${code}/preferences`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: next }),
      })
      const body = await answerOf<{ preferences?: CarrierPreferences; error?: string }>(res)
      if (!res.ok) say({ tone: 'danger', title: 'Not saved', description: body?.error ?? `Nexus answered ${res.status}.` })
      else setSaved(body?.preferences ?? { ...saved, [key]: next })
      await reload()
    } catch (e) {
      say({ tone: 'danger', title: 'Not saved', description: e instanceof Error ? e.message : 'No answer.' })
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className={s.body}>
      <div>
        {preferenceRows(code, saved).map((p) => (
          <div key={p.key} className={s.pref}>
            <div>
              <b>{p.title}</b>{p.storedOnly && <> <Tag tone="warning">Saved, not used yet</Tag></>}
              <p className={s.p}>{p.text}</p>
            </div>
            <Toggle
              checked={p.on}
              aria-label={p.title}
              aria-disabled={held || saving ? true : undefined}
              aria-description={held ?? (saving ? 'Saving…' : undefined)}
              title={held ?? undefined}
              onChange={(next) => { if (!held) void flip(p.key, next) }}
            />
          </div>
        ))}
      </div>
      <p className={s.p}>To pick a carrier for some orders, use <Link className="nds-cell-title-link" href={outboundHref('shippingRules')}>Shipping rules</Link>.</p>
    </div>
  )
}

// ── Webhook ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Board O99: Analytics and End of day from every carrier tab (O31, O31b, O31c, O31d), not only Metrics / Pickups. */
function CarrierCrossLinks() {
  const link = (id: 'analytics' | 'endOfDay', words: string) =>
    outboundRoute(id).live ? <Link className="nds-cell-title-link" href={outboundHref(id)}>{words}</Link> : words
  return (
    <p className={s.p}>
      All carriers side by side: {link('analytics', 'Analytics')}. Today&apos;s pickups for every carrier are on {link('endOfDay', 'End of day')}.
    </p>
  )
}

function WebhookTab({ answer, heldReason, askRotate }: { answer: CarriersAnswer | null; heldReason: string | null; askRotate: () => void }) {
  const w = webhookView(answer, Date.now())
  const connected = isOn(answer, 'SENDCLOUD')
  return (
    <div className={s.body}>
      <Card header="Messages from Sendcloud" headingLevel={3}>
        <KeyValue
          columns={3}
          items={[
            { label: 'Address to paste in Sendcloud', value: <span className={s.mono}>{w.address}</span> },
            { label: 'Secret', value: w.secretMono ? <span className={s.mono}>{w.secret}</span> : w.secret },
            { label: 'Last message', value: w.last },
          ]}
        />
        {w.steps && <p className={s.steps}>{w.steps}</p>}
        <div className={`${s.row} ${s.rowTop}`}>
          <Button size="sm" onClick={askRotate} heldReason={heldReason ?? (connected ? null : 'Connect Sendcloud first: the secret is kept with its connection.')}>
            <Key size={13} aria-hidden /> Make a new secret…
          </Button>
        </div>
      </Card>
    </div>
  )
}

// ── The window ───────────────────────────────────────────────────────────────────────────────────────────────────────

export function CarrierWindow({
  code, tab, onTab, answer, loading, error, onRetry, onClose, reload, onDisconnected, nav, heldReason, returnFocusTo,
}: CarrierWindowProps) {
  const [notice, setNotice] = useState<Notice | null>(null)
  const [ask, setAsk] = useState<'disconnect' | 'rotate' | null>(null)
  const [busy, setBusy] = useState(false)
  const [disconnectKey] = useState(() => new CommandKey())
  // Another carrier or another tab: the last press's words belong to it, not to this one.
  useEffect(() => { setNotice(null) }, [code, tab])
  const shown = code ?? 'SENDCLOUD'
  const status = statusWords(answer, shown)
  const tabs = code ? carrierTabs(code) : []

  const disconnect = async () => {
    if (busy) return
    setBusy(true)
    try {
      const sent = await sendCommand<{ error?: string }>(disconnectKey, `${getBackendUrl()}${API}/SENDCLOUD/disconnect`, { ...JSON_POST, body: JSON.stringify({}) })
      if (keepsKey(sent.response.status, sent.body)) {
        setNotice({ tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${sent.response.status}. Check the status after the reload before you press Disconnect again.` })
        setAsk(null)
        return
      }
      const n = disconnectNotice(sent.response.ok, sent.body)
      setAsk(null)
      await reload()
      if (sent.response.ok) onDisconnected(n)
      else setNotice(n)
    } catch (e) {
      setNotice({ tone: 'danger', title: 'Outcome unknown', description: `${e instanceof Error ? e.message : 'No answer.'} Check the status after the reload before you press Disconnect again.` })
      setAsk(null)
    } finally {
      setBusy(false)
    }
  }

  const rotate = async () => {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`${getBackendUrl()}${API}/SENDCLOUD/webhook-secret/rotate`, JSON_POST)
      setNotice(rotateNotice(res.status, await answerOf<{ secret?: string; error?: string }>(res)))
      setAsk(null)
      await reload()
    } catch (e) {
      setNotice({ tone: 'danger', title: 'No answer', description: `${e instanceof Error ? e.message : 'No answer.'} Check the webhook's secret before you make another.` })
      setAsk(null)
    } finally {
      setBusy(false)
    }
  }

  const mode = code ? (isOn(answer, code) ? connectView(answer, code, Date.now()).mode : null) : null

  return (
    <>
      <DetailModal
        open={!!code}
        onClose={onClose}
        fixedHeight
        title={carrierName(shown)}
        subtitle={answer ? keysWords(answer, shown) : undefined}
        meta={answer ? (
          <>
            <Tag tone={status.tone} title={status.title}>{status.label}</Tag>
            {mode && <Tag tone={mode.tone} title={mode.title}>{mode.label}</Tag>}
          </>
        ) : undefined}
        tabs={tabs}
        activeTab={tab}
        onTabChange={(id) => onTab(id as CarrierTab)}
        tabsLabel="Carrier settings"
        nav={nav}
        loading={loading}
        error={error ?? undefined}
        onRetry={onRetry}
        footer={<Button variant="primary" onClick={onClose}>Done</Button>}
        returnFocusTo={returnFocusTo}
      >
        {code && answer && (
          <div className={s.body}>
            {notice && (
              <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>
                {notice.description}
                {notice.secret && <span className={`${s.mono} ${s.secret}`}>{notice.secret}</span>}
              </Banner>
            )}
            {tab === 'connect' && (
              <ConnectTab key={code} code={code} answer={answer} heldReason={heldReason} say={setNotice} reload={reload} askDisconnect={() => setAsk('disconnect')} />
            )}
            {tab === 'accounts' && code === 'SENDCLOUD' && <AccountsTab answer={answer} heldReason={heldReason} say={setNotice} reload={reload} />}
            {tab === 'services' && code === 'SENDCLOUD' && <ServicesTab answer={answer} heldReason={heldReason} say={setNotice} />}
            {tab === 'sender' && <SenderTab heldReason={heldReason} connected={isOn(answer, 'SENDCLOUD')} say={setNotice} />}
            {tab === 'prefs' && <PrefsTab key={code} code={code} answer={answer} heldReason={heldReason} say={setNotice} reload={reload} />}
            {tab === 'pickups' && code === 'SENDCLOUD' && <PickupsTab connected={isOn(answer, 'SENDCLOUD')} heldReason={heldReason} say={setNotice} />}
            {tab === 'metrics' && <MetricsTab key={code} code={code} say={setNotice} />}
            {tab === 'webhook' && <WebhookTab answer={answer} heldReason={heldReason} askRotate={() => setAsk('rotate')} />}
            <CarrierCrossLinks />
          </div>
        )}
      </DetailModal>
      <Modal
        open={ask === 'disconnect'}
        onClose={() => setAsk(null)}
        title={DISCONNECT_WORDS.title}
        subtitle={DISCONNECT_WORDS.subtitle}
        size="md"
        closeHeld={busy ? 'Disconnecting…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={() => setAsk(null)}>{DISCONNECT_WORDS.keep}</Button>
            <Button variant="danger" onClick={() => void disconnect()} heldReason={busy ? 'Disconnecting…' : null}>{DISCONNECT_WORDS.confirm}</Button>
          </>
        )}
      >
        <ul className="nds-grid-confirm-list">{DISCONNECT_WORDS.lines.map((l) => <li key={l}>{l}</li>)}</ul>
      </Modal>
      <Modal
        open={ask === 'rotate'}
        onClose={() => setAsk(null)}
        title={ROTATE_WORDS.title}
        subtitle={ROTATE_WORDS.subtitle}
        closeHeld={busy ? 'Making the secret…' : null}
        footer={(
          <>
            <Button data-autofocus onClick={() => setAsk(null)}>{ROTATE_WORDS.cancel}</Button>
            <Button variant="primary" onClick={() => void rotate()} heldReason={busy ? 'Making the secret…' : null}>{ROTATE_WORDS.confirm}</Button>
          </>
        )}
      >
        <p className={s.p}>{ROTATE_WORDS.body}</p>
      </Modal>
    </>
  )
}
