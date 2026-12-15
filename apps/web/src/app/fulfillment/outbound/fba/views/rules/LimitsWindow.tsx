'use client'

/**
 * FBA v3 FW-21 — the limits window (`?view=rules&rule=limits`; board F33 top; "Edit limits" on Rules and Today): one save.
 *
 *   left    Money (€ per send, € per month) · Size of one send (units, units a SKU, boxes, pallets) · Stock, capacity,
 *           data (own floor, FBA stock age) · the fixed rules · Capacity at Amazon this month per market (m³ per storage
 *           type, typed; at Amazon / booked / left from Today, the server's words while those are not known)
 *   right   "These limits on the last 30 nights · nothing saved" (POST …/limits/replay with the typed limits, a read) ·
 *           Who may change this
 *   footer  saved / defaults · Cancel · Save limits
 *
 * Writes (keyed, `sendCommand`): PUT /api/fba/inbound/automation/limits (only the keys that changed) and, per market whose
 * capacity changed, PUT /api/fba/inbound/settings/markets/:marketplace { capacity }. Raising a € limit and typing
 * capacity are the Owner's: held for anyone else with the reason (the server answers 403 too). A 409 shows the server's
 * sentence with "Load the new numbers". Esc closes. No control here changes an Amazon FBA quantity or turns Auto on.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { euros, type FbaAutoLimitKey } from '@nexus/shared/fba-limits'

import { Banner, Field, Modal } from '@/design-system/components'
import { DayBars } from '@/design-system/charts/day-bars'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand, useCommandKey } from '@/lib/command-key'

import { ConflictBanner } from '../../../../_ui/AreaStates'
import { writeOutcome } from '../../fbaShipments'
import { useGet } from '../useGet'
import { capacityViews, COMING_LATER, monthWords, type TodayAnswer } from '../today/todayModel'
import { errorOf } from './settingsModel'
import {
  LIMITS_COPY, LIMITS_ROUTE, LIMIT_KEY_WORDS, MARKET_SETTINGS_ROUTE, REPLAY_KEYS, REPLAY_ROUTE, capacityBodies,
  capacityForm, capacityTypes, limitsBody, limitsForm, limitsSaveHeld, proposedLimits, readLimitsView, readMarketSettings, readReplay,
  replayAxis, replayDays, romeMonth, type CapacityForm, type LimitsForm, type ReplayRead,
} from './limitsModel'
import s from './rules.module.css'

type Notice = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string }

const UNKNOWN = 'The server did not answer in time. It may have saved it: look again before you press again.'
const OWNER_ONLY = 'Owner only: typing capacity is the Owner’s.'
const STORAGE_WORDS: Readonly<Record<string, string>> = { STANDARD: 'Standard', OVERSIZE: 'Oversize', APPAREL: 'Apparel', FOOTWEAR: 'Footwear', EXTRA_LARGE: 'Extra-large' }
const UNIT: Record<FbaAutoLimitKey, string> = { sendEurCents: '€', monthEurCents: '€', sendUnits: 'u', skuUnits: 'u', sendBoxes: '', sendPallets: '', ownFloorDays: 'd', dataMaxHours: 'h' }

export default function LimitsWindow({ today, isOwner, heldReason, onClose, onSaved }: {
  today: TodayAnswer | null
  /** The Owner (Today's `viewer.mayEditLimits`): raises a € limit and types capacity. */
  isOwner: boolean
  heldReason: string | null
  onClose: () => void
  onSaved: (notice: Notice) => void
}) {
  const limits = useGet(LIMITS_ROUTE, readLimitsView)
  const markets = useGet(MARKET_SETTINGS_ROUTE, readMarketSettings)
  const saveKey = useCommandKey()
  const month = romeMonth(Date.now())

  const [form, setForm] = useState<LimitsForm | null>(null)
  const [cap, setCap] = useState<CapacityForm | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (limits.data && !form) setForm(limitsForm(limits.data.limits)) }, [limits.data, form])
  useEffect(() => { if (markets.data && !cap) setCap(capacityForm(markets.data, month)) }, [markets.data, cap, month])

  const saved = limits.data?.limits ?? null
  const capBodies = useMemo(() => (markets.data && cap ? capacityBodies(markets.data, cap, month) : []), [markets.data, cap, month])
  const set = (key: FbaAutoLimitKey, text: string) => { setForm((f) => (f ? { ...f, [key]: text } : f)); setError(null) }

  // ── the replay: the typed limits over the last 30 nights (a read; nothing saved), 400 ms after typing stops ──
  const [replay, setReplay] = useState<{ data: ReplayRead | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true })
  const proposed = useMemo(() => (saved && form ? JSON.stringify(proposedLimits(saved, form)) : null), [saved, form])
  const seq = useRef(0)
  useEffect(() => {
    if (proposed === null) return
    const mine = ++seq.current
    setReplay((r) => ({ ...r, loading: true }))
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`${getBackendUrl()}${REPLAY_ROUTE}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: proposed })
          const body = await res.json().catch(() => null)
          if (mine !== seq.current) return
          setReplay({ data: readReplay(res.status, body), error: null, loading: false })
        } catch (e) {
          if (mine !== seq.current) return
          setReplay((r) => ({ data: r.data, error: e instanceof Error ? e.message : 'The replay got no answer.', loading: false }))
        }
      })()
    }, 400)
    return () => clearTimeout(timer)
  }, [proposed])

  // ── Save: the limits that changed, then each market's capacity that changed ──
  const reload = useCallback(() => { setConflict(null); setForm(null); setCap(null); limits.reload(); markets.reload() }, [limits, markets])
  const save = useCallback(async () => {
    if (!saved || !form) return
    setBusy(true); setError(null); setConflict(null)
    const done: string[] = []
    try {
      const body = limitsBody(saved, form)
      if (Object.keys(body).length > 0) {
        const { response, body: answer } = await sendCommand(saveKey, `${getBackendUrl()}/api/fba/inbound/automation/limits`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        })
        const outcome = writeOutcome(response.status, answer)
        if (response.status === 409) { setConflict(errorOf(response.status, answer)); return }
        if (outcome === 'unknown') { setError(UNKNOWN); return }
        if (outcome === 'refused') { setError(errorOf(response.status, answer)); return }
        done.push(`${Object.keys(body).length} ${Object.keys(body).length === 1 ? 'limit' : 'limits'}`)
      }
      for (const c of capBodies) {
        const { response, body: answer } = await sendCommand(commandKeyFor(`fba-market-capacity:${c.market}:${month}`), `${getBackendUrl()}/api/fba/inbound/settings/markets/${encodeURIComponent(c.market)}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c.body),
        })
        const outcome = writeOutcome(response.status, answer)
        const head = done.length ? `Saved ${done.join(' and ')}. ` : ''
        if (response.status === 409) { setConflict(`${head}${errorOf(response.status, answer)}`); return }
        if (outcome === 'unknown') { setError(`${head}${UNKNOWN}`); return }
        if (outcome === 'refused') { setError(`${head}Amazon ${c.market} capacity: ${errorOf(response.status, answer)}`); return }
        done.push(`capacity for Amazon ${c.market}`)
      }
      onSaved({ tone: 'success', title: 'Limits saved', description: `${done.join(' and ')} saved. It counts from the next run; the audit log keeps before → after.` })
      onClose()
    } catch {
      setError(UNKNOWN)
    } finally {
      setBusy(false)
    }
  }, [saved, form, capBodies, saveKey, month, onSaved, onClose])

  const held = heldReason ?? (busy ? 'Saving…' : limitsSaveHeld({ saved, form, isOwner, capacityChanged: capBodies.length > 0 }))
  const l = limits.data
  const field = (key: FbaAutoLimitKey, hint?: string) => (
    <Field label={LIMIT_KEY_WORDS[key]} hint={hint}>
      <Input
        size="sm"
        inputMode={key === 'sendEurCents' || key === 'monthEurCents' ? 'decimal' : 'numeric'}
        suffix={UNIT[key] || undefined}
        value={form?.[key] ?? ''}
        readOnly={!!heldReason}
        onChange={(e) => set(key, e.target.value)}
      />
    </Field>
  )
  const days = replay.data ? replayDays(replay.data) : []
  const capViews = today ? capacityViews(today) : []
  const types = markets.data ? capacityTypes(markets.data, month) : []

  const footer = (
    <>
      <span className={s.muted}>{l ? (l.source === 'DEFAULTS' ? LIMITS_COPY.defaults : LIMITS_COPY.saved(l.set.length)) : 'Reading the limits…'}</span>
      <span className="grow" />
      <Button onClick={onClose}>{LIMITS_COPY.cancel}</Button>
      <Button variant="primary" heldReason={held} onClick={() => void save()}>{LIMITS_COPY.save}</Button>
    </>
  )

  return (
    <Modal open onClose={onClose} size="xl" sheet title={LIMITS_COPY.title} subtitle={LIMITS_COPY.sub} footer={footer}>
      <div className={s.stack} data-fba-limits-window>
        <ConflictBanner sentence={conflict} onReload={reload} reading={limits.loading} />
        {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
        {limits.error && <Banner tone="warning" title="Could not read the limits" action={<Button size="sm" onClick={limits.reload}>Try again</Button>}>{limits.error}</Banner>}
        {!form && !limits.error && <Skeleton height={120} />}
        {form && (
          <div className={s.windowSplit}>
            <div className={s.col}>
              <span className={s.h3}>{LIMITS_COPY.money}</span>
              <div className={s.pair}>
                {field('sendEurCents', replay.data?.largestSendCents != null ? `largest of 30 nights: ${euros(replay.data.largestSendCents)}` : undefined)}
                {field('monthEurCents', l ? `used ${euros(l.month.usedCents)}` : undefined)}
              </div>
              <p className={s.sub}>{LIMITS_COPY.moneyNote}{!isOwner && ' Only the Owner raises a € limit; you may lower it.'}</p>

              <span className={s.h3}>{LIMITS_COPY.size}</span>
              <div className={s.pair}>
                {field('sendUnits')}
                {field('skuUnits', 'a rule may go lower')}
              </div>
              <div className={s.pair}>
                {field('sendBoxes')}
                {field('sendPallets', '1200×800, ≤ 500 kg')}
              </div>

              <span className={s.h3}>{LIMITS_COPY.stock}</span>
              <div className={s.pair}>
                {field('ownFloorDays', 'days of own sales kept')}
                {field('dataMaxHours', 'skips the whole run')}
              </div>
              <p className={s.fixedLine}><Check size={14} aria-hidden /> {LIMITS_COPY.capacityFixed}</p>
              <p className={s.sub}>{LIMITS_COPY.fixed}</p>

              <span className={s.h3}>{LIMITS_COPY.capacityTitle(monthWords(month))}</span>
              <p className={s.sub}>{LIMITS_COPY.capacitySub}</p>
              {markets.error && <Banner tone="warning" title="Could not read the markets" action={<Button size="sm" onClick={markets.reload}>Try again</Button>}>{markets.error}</Banner>}
              {!cap && !markets.error && <Skeleton height={40} />}
              {cap && Object.keys(cap).length === 0 && <p className={s.muted}>No active Amazon market.</p>}
              {cap && Object.entries(cap).map(([market, typed]) => {
                const view = capViews.find((v) => v.market === market)
                return (
                  <fieldset key={market} className={s.group} data-fba-capacity={market}>
                    <legend className="nds-field-lbl">Amazon {market}</legend>
                    <div className={s.triple}>
                      {types.map((t) => {
                        const row = view?.rows.find((r) => r.type === t)
                        const fill = row ? (row.atAmazon !== null ? row.words : `${COMING_LATER}: ${row.later ?? 'at Amazon and left are not known yet'}`) : undefined
                        return (
                          <Field key={t} label={STORAGE_WORDS[t] ?? t} hint={!isOwner ? OWNER_ONLY : fill}>
                            <Input
                              size="sm"
                              inputMode="decimal"
                              suffix="m³"
                              value={typed[t] ?? ''}
                              readOnly={!isOwner || !!heldReason}
                              placeholder="not typed"
                              onChange={(e) => { const v = e.target.value; setCap((c) => (c ? { ...c, [market]: { ...c[market], [t]: v } } : c)); setError(null) }}
                            />
                          </Field>
                        )
                      })}
                    </div>
                    {view?.stale && <p className={s.warn}>{view.stale}</p>}
                  </fieldset>
                )
              })}
            </div>

            <div className={s.col}>
              <span className={s.h3}>{LIMITS_COPY.replayTitle}</span>
              {replay.error && <Banner tone="warning" title="Could not replay the 30 nights">{replay.error}</Banner>}
              {!replay.data && !replay.error && <Skeleton height={120} />}
              {replay.data && (
                <div aria-busy={replay.loading || undefined}>
                  <DayBars label="Sends per night with these limits" days={days} keys={REPLAY_KEYS} {...replayAxis(replay.data)} />
                  <p className={s.text}>{replay.data.words}</p>
                </div>
              )}
              <div className={s.testPanel}>
                <span className={s.h3}>{LIMITS_COPY.whoTitle}</span>
                <p className={s.sub}>{LIMITS_COPY.who}</p>
                {!isOwner && <p className={s.sub}>You are not the Owner: lowering is yours; raising a € limit and capacity are held.</p>}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
