'use client'

/**
 * Outbound › Carriers (`/fulfillment/outbound/carriers`, plan U15; board O31Carriers): who prints our labels.
 *
 *   header       "Refresh carrier numbers" (rebuilds every carrier's kept numbers; `sendCommand`)
 *   notices      the last press's answer; "Sendcloud is not connected" + Connect Sendcloud; a failed read + Try again
 *   Connections  a card per carrier (Sendcloud, Amazon Buy Shipping, Manual labels): status, mode, last check, last label,
 *                Settings / Connect (opens its window)
 *   Through      the carriers Sendcloud prints for, 8 of 11 until "Show all 11"
 *   Window       `?carrier=<code>&tab=<tab>` opens the carrier's DetailModal (`CarrierWindow`); J / K walk the carriers;
 *                Esc and Done give the focus back to the carrier's card button
 *
 * Phone (< 720 px): the cards stack (one column under 900 px, as drawn) and the window is a full-screen sheet. No grid on
 * the page, so no key-hint icon: the window's ▲ ▼ buttons carry J / K in their tooltips. Everything shown is in the
 * address. The page reads GET /fulfillment/carriers (rows, label modes, key ends, the webhook's state).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw, Settings, Truck } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, Card } from '@/design-system/components'
import type { DetailNav } from '@/design-system/patterns'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, keepsKey, sendCommand } from '@/lib/command-key'
import { useRouter } from '@/lib/workspaces/navigation'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { OUTBOUND_ROOT } from '../../_shell/outbound-nav'
import { needsPermission } from '../../_lib/heldWords'
import { CarrierWindow } from './CarrierWindow'
import {
  CARRIER_CODES, cardView, carrierTabs, isOn, parseCarrierParams, refreshNotice, viaView, withCarrierParams,
  type CarrierCode, type CarrierParams, type CarrierTab, type CarriersAnswer, type Notice,
} from './carrierWindowModel'
import s from './carriers.module.css'

const CARRIERS_PATH = `${OUTBOUND_ROOT}/carriers`

/** The card's button of a carrier: where its window gives the focus back. */
const cardButton = (code: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-carrier-open="${CSS.escape(code)}"]`)

interface Loaded { answer: CarriersAnswer | null; error: string | null; status: number | null }

export default function CarriersClient() {
  const router = useRouter()
  const search = useSearchParams()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('carriers.manage')
  const held = canManage ? null : needsPermission('Manage carriers', 'change carrier settings')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseCarrierParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const setState = useCallback((next: CarrierParams) => {
    router.replace(`${CARRIERS_PATH}${withCarrierParams(queryRef.current, next)}`, { scroll: false })
  }, [router])

  // ── The read ──
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/carriers`, { cache: 'no-store', signal: controller.signal })
      const body = (await res.json().catch(() => null)) as (CarriersAnswer & { error?: string }) | null
      if (controller.signal.aborted) return
      // A failed refresh keeps the cards it has (and says so).
      setLoaded((prev) => (res.ok && body
        ? { answer: body, error: null, status: res.status }
        : { answer: prev?.answer ?? null, error: body?.error ?? `Nexus answered ${res.status}.`, status: res.status }))
    } catch (e) {
      if (controller.signal.aborted) return
      setLoaded((prev) => ({ answer: prev?.answer ?? null, error: e instanceof Error ? e.message : 'The carriers did not answer.', status: null }))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => abort.current?.abort(), [])
  const answer = loaded?.answer ?? null
  const forbidden = loaded?.status === 403

  // ── Notices, "Show all 11" ──
  const [notice, setNotice] = useState<Notice | null>(null)
  const [viaAll, setViaAll] = useState(false)
  const sendcloudOn = isOn(answer, 'SENDCLOUD')
  const via = viaView(sendcloudOn, viaAll)
  const now = Date.now()
  const cards = CARRIER_CODES.map((code) => cardView(answer, code, now))

  // ── Refresh carrier numbers (one key per press; a lost answer sent again is the same press) ──
  const refreshKey = useRef(new CommandKey())
  const [refreshing, setRefreshing] = useState(false)
  const refreshNumbers = useCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    setNotice(null)
    try {
      const { response, body } = await sendCommand<{ carriersScanned?: number; error?: string }>(
        refreshKey.current, `${getBackendUrl()}/api/fulfillment/carriers/metrics/refresh`, { method: 'POST' })
      setNotice(keepsKey(response.status, body)
        ? { tone: 'danger', title: 'Outcome unknown', description: `Nexus answered ${response.status}. Press Refresh carrier numbers again: it runs once.` }
        : refreshNotice(response.ok, body))
    } catch (e) {
      setNotice({ tone: 'danger', title: 'Outcome unknown', description: `${e instanceof Error ? e.message : 'No answer.'} Press Refresh carrier numbers again: it runs once.` })
    } finally {
      setRefreshing(false)
    }
  }, [refreshing])

  // ── The window ──
  const open = useCallback((code: CarrierCode, tab: CarrierTab = 'connect') => {
    setNotice(null)
    setState({ carrier: code, tab })
  }, [setState])
  const lastOpen = useRef<CarrierCode | null>(null)
  if (state.carrier) lastOpen.current = state.carrier
  const nav: DetailNav = {
    ids: CARRIER_CODES,
    current: state.carrier ?? '',
    // The next carrier keeps the tab when it has it, else opens on Connect.
    onGo: (id) => {
      const code = id as CarrierCode
      setState({ carrier: code, tab: carrierTabs(code).some((t) => t.id === state.tab) ? state.tab : 'connect' })
    },
    noun: 'carrier',
  }
  const close = useCallback(() => setState({ carrier: null, tab: 'connect' }), [setState])
  const returnFocusTo = useCallback(() => (lastOpen.current ? cardButton(lastOpen.current) : null), [])
  const onDisconnected = useCallback((n: Notice) => {
    close()
    setNotice(n)
  }, [close])

  return (
    <OutboundFrame
      title="Carriers"
      subtitle="Who prints our labels: connections, accounts per warehouse, services, pickups"
      actions={(
        <Button size="sm" onClick={() => void refreshNumbers()} heldReason={held ?? (refreshing ? 'Rebuilding the numbers…' : null)}>
          <RefreshCw size={13} aria-hidden /> Refresh carrier numbers
        </Button>
      )}
    >
      <div className={s.page}>
        {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={() => setNotice(null)}>{notice.description}</Banner>}
        {loaded?.error && (
          <Banner
            tone="danger"
            title={forbidden ? 'You cannot see the carriers' : 'The carriers could not be read'}
            action={forbidden ? undefined : <Button size="sm" onClick={() => void load()}>Try again</Button>}
          >
            {forbidden
              ? needsPermission('Manage carriers', 'see and change carrier settings')
              : answer ? `${loaded.error} The cards below are from the last read.` : `${loaded.error} Nothing was changed.`}
          </Banner>
        )}
        {answer && !sendcloudOn && (
          <Banner
            tone="warning"
            title="Sendcloud is not connected"
            action={<Button size="sm" onClick={() => open('SENDCLOUD')} heldReason={held}>Connect Sendcloud</Button>}
          >
            Own-warehouse orders outside Amazon can get a shipment, but no label until a carrier is connected.
          </Banner>
        )}

        <section className={s.sec} aria-labelledby="carriers-connections">
          <h2 className={s.h} id="carriers-connections">Connections <span className={s.count}>{cards.length}</span></h2>
          <div className={s.cards}>
            {cards.map((c) => (
              <Card key={c.code} padded className={s.card} aria-label={c.name} role="region">
                <div className={s.top}>
                  <span className={`${s.ico}${c.on ? ` ${s.icoOn}` : ''}`}><Truck size={18} aria-hidden /></span>
                  <div>
                    <div className={s.name}>
                      {c.name}
                      {answer ? <Tag tone={c.status.tone} title={c.status.title}>{c.status.label}</Tag> : <Skeleton width={70} height={18} />}
                      {c.mode && <Tag tone={c.mode.tone} title={c.mode.title}>{c.mode.label}</Tag>}
                    </div>
                    <p className={s.d}>{c.d}</p>
                  </div>
                </div>
                {(c.verified || c.used) && (
                  <div className={s.meta}>
                    {c.verified && <span>{c.verified}</span>}
                    {c.used && <span>{c.used}</span>}
                  </div>
                )}
                <div className={s.foot}>
                  <Button
                    size="sm"
                    data-carrier-open={c.code}
                    onClick={() => open(c.code)}
                    heldReason={answer ? null : forbidden ? needsPermission('Manage carriers', 'open carrier settings') : 'Reading the carriers…'}
                  >
                    <Settings size={13} aria-hidden /> {c.button}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </section>

        <section className={s.sec} aria-labelledby="carriers-via">
          <h2 className={s.h} id="carriers-via">Through Sendcloud <span className={s.count}>{via.count}</span></h2>
          <p className={s.p}>These carriers need no keys of their own: the Sendcloud connection prints their labels.</p>
          <div className={s.cardsSm}>
            {via.items.map((v) => (
              <Card key={v.code} className={s.mini}>
                <div className={s.name}>{v.name}{answer && <Tag tone={v.tone}>{v.word}</Tag>}</div>
                <p className={s.dMini}>{v.d}</p>
              </Card>
            ))}
          </div>
          {via.more && <div><Button size="sm" onClick={() => setViaAll(true)}>{via.more}</Button></div>}
        </section>
      </div>

      <CarrierWindow
        code={state.carrier}
        tab={state.tab}
        onTab={(tab) => state.carrier && setState({ carrier: state.carrier, tab })}
        answer={answer}
        loading={!answer && !loaded?.error}
        error={!answer && loaded?.error ? loaded.error : null}
        onRetry={() => void load()}
        onClose={close}
        reload={load}
        onDisconnected={onDisconnected}
        nav={nav}
        heldReason={held}
        returnFocusTo={returnFocusTo}
      />
    </OutboundFrame>
  )
}
