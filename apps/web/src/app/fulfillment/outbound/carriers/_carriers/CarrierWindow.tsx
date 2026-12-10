'use client'

/**
 * Outbound › Carriers — one carrier's window (`?carrier=<code>&tab=<tab>`, board O31Carriers): the DS DetailModal,
 * centred on a desktop and a full-screen sheet on a phone. J / K walk the three carriers; Esc and Done give the focus
 * back to the carrier's card button.
 *
 *   header   name · its keys · status and mode tags                                   ▲ n of 3 ▼ · Close
 *   tabs     as drawn per carrier; this build: Connect · Sender · Preferences · Webhook (carrierWindowModel BUILT_TABS)
 *   Connect  Status · Mode · Keys · Checked · Last label; Test connection; held "Switch to test mode" (Coming later);
 *            Disconnect… (Sendcloud). Not connected: the keys to paste (Sendcloud) or Connect (Amazon Buy Shipping)
 *   Sender   per warehouse: the sender address in Sendcloud and the account that buys its labels (saved on change)
 *   Prefs    the switches the server reads, saved on press; the signature is stored only ("Saved, not used yet")
 *   Webhook  the address to paste in Sendcloud, the secret's end, the last update; "Make a new secret…"
 *   footer   Done
 *
 * Connect, Test and Disconnect post with an Idempotency-Key (`sendCommand`). The webhook secret's rotate does not: a
 * receipt would keep the new secret in plain text, so the confirm and the held button guard a double press instead.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { Check, Key } from 'lucide-react'
import { Banner, Card, Field, KeyValue, Modal } from '@/design-system/components'
import { NexusGrid, type ColDef, type ICellRendererParams } from '@/design-system/grid'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Input, Select, Tag, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, keepsKey, sendCommand } from '@/lib/command-key'
import Link from '@/lib/workspaces/Link'
import { OUTBOUND_ROOT } from '../../_shell/outbound-nav'
import {
  AMAZON_TEST_HELD, DISCONNECT_WORDS, ROTATE_WORDS, TEST_MODE_HELD, WEBHOOK_PATH, carrierName, carrierTabs, connectNotice, connectView,
  disconnectNotice, isOn, keysWords, preferenceRows, prefsHeld, rotateNotice, senderRows, statusWords, testNotice, webhookView,
  type CarrierAccount, type CarrierCode, type CarrierPreferences, type CarrierTab, type CarriersAnswer, type Notice, type Option,
  type PreferenceKey, type SenderAddress, type SenderRow, type Warehouse,
} from './carrierWindowModel'
import s from './carriers.module.css'

const API = '/api/fulfillment/carriers'
/** A JSON POST; a body is always sent (Fastify answers 400 to a JSON content type with an empty body). */
const JSON_POST: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }

async function answerOf<T>(res: Response): Promise<T | null> {
  return (await res.json().catch(() => null)) as T | null
}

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
            { label: 'Last label', value: v.lastLabel },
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
      const get = (path: string) => fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
      // Sendcloud's sender list is asked only with a connection: without one the API refuses it (400).
      const [w, snd, acc] = await Promise.all([
        get('/api/fulfillment/warehouses?shared=include'), connected ? get(`${API}/SENDCLOUD/sender-addresses`) : null, get(`${API}/SENDCLOUD/accounts`),
      ])
      if (!w.ok) throw new Error((await answerOf<{ error?: string }>(w))?.error ?? `Nexus answered ${w.status}.`)
      const sb = snd ? await answerOf<{ items?: SenderAddress[]; error?: string }>(snd) : null
      const ab = acc.ok ? await answerOf<{ items?: CarrierAccount[] }>(acc) : null
      setData({
        warehouses: (await answerOf<{ items?: Warehouse[] }>(w))?.items ?? [],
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
          <NexusGrid<SenderRow> plain density="compact" rowData={rows} columnDefs={SENDER_COLUMNS} getRowId={SENDER_ROW_ID} context={context} />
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
      <p className={s.p}>To pick a carrier for some orders, use <Link className="nds-cell-title-link" href={`${OUTBOUND_ROOT}/rules`}>Shipping rules</Link>.</p>
    </div>
  )
}

// ── Webhook ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function WebhookTab({ answer, heldReason, askRotate }: { answer: CarriersAnswer | null; heldReason: string | null; askRotate: () => void }) {
  const w = webhookView(answer, Date.now())
  const connected = isOn(answer, 'SENDCLOUD')
  return (
    <div className={s.body}>
      <Card header="Status updates from Sendcloud" headingLevel={3}>
        <KeyValue
          columns={3}
          items={[
            { label: 'Address to paste in Sendcloud', value: <span className={s.mono}>{WEBHOOK_PATH}</span> },
            { label: 'Secret', value: w.secretMono ? <span className={s.mono}>{w.secret}</span> : w.secret },
            { label: 'Last update received', value: w.last },
          ]}
        />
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
            {tab === 'sender' && <SenderTab heldReason={heldReason} connected={isOn(answer, 'SENDCLOUD')} say={setNotice} />}
            {tab === 'prefs' && <PrefsTab key={code} code={code} answer={answer} heldReason={heldReason} say={setNotice} reload={reload} />}
            {tab === 'webhook' && <WebhookTab answer={answer} heldReason={heldReason} askRotate={() => setAsk('rotate')} />}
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
