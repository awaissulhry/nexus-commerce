'use client'

/**
 * Outbound › Carriers (`/fulfillment/outbound/carriers`, plan U15; board O31Carriers): who prints our labels.
 *
 *   header       "Refresh carrier numbers" (rebuilds every carrier's kept numbers; `sendCommand`)
 *   notices      the last press's answer; "Sendcloud is not connected" + Connect Sendcloud; a failed read + Try again
 *   Connections  a card per carrier (Sendcloud, Amazon Buy Shipping, Manual labels): a status dot by the name (the words in
 *                its InfoTip with what it does and the last check), the mode Pill, last label, and the on-time bar of the
 *                last 30 days (GET /carriers/:code/metrics, one read per connected carrier), Settings / Connect
 *   Through      visual pass (board O31): the 11 carriers Sendcloud prints for as chips, a glyph per thing they do
 *                (labels, rates, pickup, cash on delivery) and the legend under them; the full words in each chip's title
 *   Window       `?carrier=<code>&tab=<tab>` opens the carrier's DetailModal (`CarrierWindow`); J / K walk the carriers;
 *                Esc and Done give the focus back to the carrier's card button
 *
 * Phone (< 720 px): the cards stack (one column under 900 px, as drawn) and the window is a full-screen sheet. No grid on
 * the page, so no key-hint icon: the window's ▲ ▼ buttons carry J / K in their tooltips. Everything shown is in the
 * address. The page reads GET /fulfillment/carriers (rows, label modes, key ends, the webhook's state).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Euro, HandCoins, RefreshCw, Settings, Tag as TagIcon, Truck, type LucideIcon } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, Card, ProgressBar } from '@/design-system/components'
import type { DetailNav } from '@/design-system/patterns'
import { Button, InfoTip, Pill, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { CommandKey, keepsKey, sendCommand } from '@/lib/command-key'
import { usePageRouter } from '../../../_area/pageRouter'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { outboundHref } from '../../_lib/outboundRoutes'
import { needsPermission } from '../../../_lib/heldWords'
import { ReadError } from '../../../_ui/ReadError'
import { CarrierWindow } from './CarrierWindow'
import {
  CARRIER_CODES, NO_ON_TIME, ON_TIME_DAYS, VIA_CAP_WORDS, cardView, carrierTabs, isOn, onTimeView, parseCarrierParams, refreshNotice,
  viaView, withCarrierParams, type CarrierCode, type ViaCap, type CarrierParams, type CarrierTab, type CarriersAnswer, type Notice,
} from './carrierWindowModel'
import { metricsPath, type CarrierMetrics } from './pickupsMetricsModel'
import s from './carriers.module.css'

/** A glyph per thing a carrier does through Sendcloud (board O31). */
const CAP_ICON: Record<ViaCap, LucideIcon> = { label: TagIcon, rates: Euro, pickup: Truck, cod: HandCoins }

const CARRIERS_PATH = outboundHref('carriers')

/** The card's button of a carrier: where its window gives the focus back. */
const cardButton = (code: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-carrier-open="${CSS.escape(code)}"]`)

interface Loaded { answer: CarriersAnswer | null; error: string | null; status: number | null }

export default function CarriersClient() {
  const router = usePageRouter()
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

  // ── The on-time bars: the last 30 days of each connected carrier (its kept numbers; a failed read draws no bar) ──
  const [onTime, setOnTime] = useState<Partial<Record<CarrierCode, CarrierMetrics | 'failed'>>>({})
  const onCodes = CARRIER_CODES.filter((code) => isOn(answer, code)).join(',')
  useEffect(() => {
    if (!onCodes) return
    const controller = new AbortController()
    for (const code of onCodes.split(',') as CarrierCode[]) {
      void fetch(`${getBackendUrl()}${metricsPath(code, ON_TIME_DAYS, false)}`, { cache: 'no-store', signal: controller.signal })
        .then(async (res) => (res.ok ? ((await res.json()) as CarrierMetrics) : 'failed' as const))
        .catch(() => 'failed' as const)
        .then((m) => { if (!controller.signal.aborted) setOnTime((prev) => ({ ...prev, [code]: m })) })
    }
    return () => controller.abort()
  }, [onCodes])

  // ── Notices ──
  const [notice, setNotice] = useState<Notice | null>(null)
  const sendcloudOn = isOn(answer, 'SENDCLOUD')
  const via = viaView(sendcloudOn)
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
        {loaded?.error && forbidden && (
          <Banner tone="danger" title="You cannot see the carriers">{needsPermission('Manage carriers', 'see and change carrier settings')}</Banner>
        )}
        {/* R-V1: the one failed-read state — the card when nothing was read yet, a warning banner over the cards shown. */}
        {!forbidden && <ReadError thing="the carriers" error={loaded?.error} shown={!!answer} onRetry={() => void load()} />}
        {answer && !sendcloudOn && (
          <Banner
            tone="warning"
            title="Sendcloud is not connected"
            action={<Button size="sm" onClick={() => open('SENDCLOUD')} heldReason={held}>Connect Sendcloud</Button>}
          >
            Own-warehouse orders outside Amazon can get a shipment, but no label until a carrier is connected.
          </Banner>
        )}

        {(answer || !loaded?.error || forbidden) && <>
        <section className={s.sec} aria-labelledby="carriers-connections">
          <h2 className={s.h} id="carriers-connections">Connections <span className={s.count}>{cards.length}</span></h2>
          <div className={s.cards}>
            {cards.map((c) => {
              const m = onTime[c.code]
              const bar = m && m !== 'failed' ? onTimeView(m) : null
              const pill = c.mode ?? (c.on ? c.status : null)
              const tip = [c.d, c.status.title, c.verified].filter(Boolean).join(' · ')
              return (
                <Card key={c.code} padded className={s.card} aria-label={c.name} role="region">
                  <div className={s.top}>
                    <span className={`${s.ico}${c.on ? ` ${s.icoOn}` : ''}`}><Truck size={18} aria-hidden /></span>
                    <div className={s.who}>
                      <div className={s.name}>
                        {answer
                          ? <span className={s.dot} data-tone={c.status.tone} aria-hidden />
                          : <Skeleton width={8} height={8} />}
                        {c.name}
                        {answer && <span className="nds-vh">{` · ${c.status.label}`}</span>}
                        <InfoTip tip={tip} />
                      </div>
                      <div className={s.meta}>
                        {pill && <Pill tone={!c.mode ? 'neutral' : pill.tone === 'warning' ? 'warning' : 'info'} dot title={pill.title}>{pill.label}</Pill>}
                        {/* R-V12: Buy Shipping says "Used through Amazon" in words beside its mode, never "Not connected". */}
                        {answer && (!c.on || c.code === 'AMAZON_BUY_SHIPPING') && <span>{c.status.label}</span>}
                        {c.used && <span>{c.used}</span>}
                      </div>
                    </div>
                  </div>
                  {c.on && (
                    <div className={s.onTime}>
                      <div className={s.onTimeHead}>
                        <span>On time · {ON_TIME_DAYS} days</span>
                        {bar && <b>{bar.pct}</b>}
                      </div>
                      {bar ? (
                        <>
                          <ProgressBar ariaLabel={`${c.name} on time, last ${ON_TIME_DAYS} days`} value={bar.value} tone="complete" />
                          <span className={s.p}>{bar.line}</span>
                        </>
                      ) : (
                        <span className={s.p}>{m === undefined ? 'Reading…' : m === 'failed' ? 'The numbers could not be read' : NO_ON_TIME}</span>
                      )}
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
              )
            })}
          </div>
        </section>

        <section className={s.sec} aria-labelledby="carriers-via">
          <h2 className={s.h} id="carriers-via">
            Through Sendcloud <span className={s.count}>{via.count}</span>
            <InfoTip tip="These carriers need no keys of their own: the Sendcloud connection prints their labels." />
          </h2>
          <ul className={s.via} aria-label="Carriers through Sendcloud">
            {via.items.map((v) => (
              <li key={v.code} className={s.viaChip} data-muted={v.tone === 'muted' || undefined} title={v.title}>
                <span>{v.short}</span>
                {v.caps.map((cap) => {
                  const Icon = CAP_ICON[cap]
                  return <Icon key={cap} size={13} aria-hidden />
                })}
                <span className="nds-vh">{`: ${v.caps.map((cap) => VIA_CAP_WORDS[cap].toLowerCase()).join(', ')}`}</span>
              </li>
            ))}
          </ul>
          <div className={s.legend} aria-hidden>
            {(Object.keys(VIA_CAP_WORDS) as ViaCap[]).map((cap) => {
              const Icon = CAP_ICON[cap]
              return <span key={cap}><Icon size={12} /> {VIA_CAP_WORDS[cap]}</span>
            })}
            <span>{via.note}</span>
          </div>
        </section>
        </>}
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
