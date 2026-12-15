'use client'

/**
 * FBA home › FBA settings v3 (`?view=rules&rule=settings`, board F41FbaSettingsV3, FW-26 — a window, opened from the
 * header level pill › Settings or "Edit in Settings" on Rules). Esc closes. One save for the page.
 *
 *   left   Capacity limits per market (m³ per storage type: this month, used + booked from Today, next month) ·
 *          Partnered-carrier terms (one tick per market, accepted by hand in Seller Central) · Run and data (nightly at,
 *          ignore inbound stuck over, keep back, the warehouses that feed Amazon, the day ruler and the supply levels from
 *          the same days) · the business defaults (days, pack, rounding, max units a day, skip the run when the FBA stock
 *          read is older than) in a disclosure
 *   right  Notifications: the matrix (FBA events — no stored choice yet, held with the reason; the supply rows are
 *          Settings › Notifications' supply alerts), quiet hours, digest, e-mail and webhook (read here)
 *   foot   saved / defaults · Cancel · Save settings
 *
 * The level is not here: it is the header pill's (`useLevelControl`). The money and size limits are the Limits window's
 * (F33); max units a day and the FBA stock age stay here (they are other server fields than the limits). Save (each keyed, `sendCommand`): PUT /api/fba/inbound/settings (only what changed) · per market that changed
 * PUT …/settings/markets/:mp { termsAccepted?, capacity? } (capacity rows from `capacityBodies`, FW-21) · PUT
 * /api/settings/notifications/supply-alerts (only what changed). Ticking terms and typing capacity are the Owner's: held
 * for anyone else with the reason (the server answers 403 too). No control here changes an Amazon FBA quantity.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ExternalLink } from 'lucide-react'

import { Banner, Disclosure, Field, Modal, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, FilterChip, Input, Select, Skeleton, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand, useCommandKey } from '@/lib/command-key'

import { ReadError } from '../../../../_ui/ReadError'
import {
  formFromSettings, isDirty, maskWebhookUrl, putBody, type SupplyAlertForm,
} from '../../../../../settings/notifications/_supplyAlerts/supplyAlertsModel'

/** Settings › Notifications' supply alerts (apps/api/src/routes/supply-alerts.routes.ts): read here, sent keyed from here. */
const SUPPLY_ALERTS_PATH = '/api/settings/notifications/supply-alerts'
import { FBA_RUN_AT_DEFAULT } from '../fbaLevel'
import { useGet } from '../useGet'
import { writeOutcome } from '../../fbaShipments'
import { capacityViews, monthWords, STORAGE_WORDS, type TodayAnswer } from '../today/todayModel'
import { MARKET_SETTINGS_ROUTE, capacityBodies, capacityForm, capacityTypes, readMarketSettings, romeMonth, type CapacityForm } from './limitsModel'
import { LOCATIONS_ROUTE, readWarehouses } from './ruleEditorModel'
import { DayRuler } from './SettingsParts'
import {
  FBA_EVENTS_HELD, FBA_PACK_OPTIONS, FBA_ROUNDING_OPTIONS, NOTIFY_CHANNELS, NOTIFY_CHANNEL_WORDS, NOTIFY_ROWS, PACK_WORDS, ROUNDING_WORDS,
  SETTINGS_COPY, errorOf, formDays, marketBodies, nextMonth, notifyFacts, notifyOn, readSupplyAlerts, savedDays, setNotify, settingsBody,
  settingsForm, supplyLevelsLine, termsForm, termsWords, usedBookedWords, type FbaSettings, type SettingsForm, type TermsForm,
} from './settingsModel'
import s from './rules.module.css'

type Notice = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string }

const UNKNOWN = 'The server did not answer in time. It may have saved them: close and look before you save again.'
const OWNER_ONLY = 'Owner only: ticking the terms and typing capacity are the Owner’s.'
const SELLER_CENTRAL = 'https://sellercentral-europe.amazon.com'
const NOTIFICATIONS_HREF = '/settings/notifications'

export default function FbaSettingsWindow({ settings, settingsError, onRetry, today, isOwner, heldReason, onClose, onSaved }: {
  settings: FbaSettings | null
  settingsError: string | null
  /** Read the settings again (the window's own Try again when nothing is shown yet). */
  onRetry?: () => void
  /** Today's read: this month's used + booked m³ per market and storage type. */
  today: TodayAnswer | null
  /** The Owner (Today's `viewer.mayEditLimits`): ticks the terms and types capacity. */
  isOwner: boolean
  heldReason: string | null
  onClose: () => void
  onSaved: (notice: Notice) => void
}) {
  const warehouses = useGet(LOCATIONS_ROUTE, readWarehouses)
  const markets = useGet(MARKET_SETTINGS_ROUTE, readMarketSettings)
  const alerts = useGet(SUPPLY_ALERTS_PATH, readSupplyAlerts)
  const key = useCommandKey()
  const alertKey = useCommandKey()
  const month = romeMonth(Date.now())
  const next = nextMonth(month)

  const [form, setForm] = useState<SettingsForm | null>(null)
  const [capNow, setCapNow] = useState<CapacityForm | null>(null)
  const [capNext, setCapNext] = useState<CapacityForm | null>(null)
  const [terms, setTerms] = useState<TermsForm | null>(null)
  const [alertForm, setAlertForm] = useState<SupplyAlertForm | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (settings && !form) setForm(settingsForm(settings)) }, [settings, form])
  useEffect(() => {
    if (!markets.data || capNow) return
    setCapNow(capacityForm(markets.data, month)); setCapNext(capacityForm(markets.data, next)); setTerms(termsForm(markets.data.markets))
  }, [markets.data, capNow, month, next])
  useEffect(() => { if (alerts.data && !alertForm) setAlertForm(formFromSettings(alerts.data.settings)) }, [alerts.data, alertForm])
  const patch = useCallback((change: Partial<SettingsForm>) => { setForm((f) => (f ? { ...f, ...change } : f)); setError(null) }, [])

  const body = settings && form ? settingsBody(settings, form) : {}
  const mBodies = useMemo(() => (markets.data && capNow && capNext && terms
    ? marketBodies(markets.data.markets, terms, [capacityBodies(markets.data, capNow, month), capacityBodies(markets.data, capNext, next)])
    : []), [markets.data, capNow, capNext, terms, month, next])
  const alertsDirty = !!alerts.data && !!alertForm && isDirty(alerts.data.settings, alertForm)
  const changes = Object.keys(body).length + mBodies.length + (alertsDirty ? 1 : 0)

  const save = useCallback(async () => {
    if (!settings || !form) return
    if (changes === 0) { onClose(); return }
    setBusy(true); setError(null)
    const done: string[] = []
    const head = () => (done.length ? `Saved ${done.join(', ')}. ` : '')
    try {
      const b = settingsBody(settings, form)
      if (Object.keys(b).length > 0) {
        const { response, body: answer } = await sendCommand(key, `${getBackendUrl()}/api/fba/inbound/settings`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
        })
        const outcome = writeOutcome(response.status, answer)
        if (outcome === 'unknown') { setError(UNKNOWN); return }
        if (outcome === 'refused') { setError(errorOf(response.status, answer)); return }
        done.push('the run and data')
      }
      for (const m of mBodies) {
        const { response, body: answer } = await sendCommand(commandKeyFor(`fba-market-settings:${m.market}`), `${getBackendUrl()}/api/fba/inbound/settings/markets/${encodeURIComponent(m.market)}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(m.body),
        })
        const outcome = writeOutcome(response.status, answer)
        if (outcome === 'unknown') { setError(`${head()}${UNKNOWN}`); return }
        if (outcome === 'refused') { setError(`${head()}Amazon ${m.market}: ${errorOf(response.status, answer)}`); return }
        done.push(`Amazon ${m.market}`)
      }
      if (alerts.data && alertForm && isDirty(alerts.data.settings, alertForm)) {
        const { response, body: answer } = await sendCommand(alertKey, `${getBackendUrl()}${SUPPLY_ALERTS_PATH}`, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(putBody(alerts.data.settings, alertForm)),
        })
        const outcome = writeOutcome(response.status, answer)
        if (outcome === 'unknown') { setError(`${head()}${UNKNOWN}`); return }
        if (outcome === 'refused') { setError(`${head()}Notifications: ${errorOf(response.status, answer)}`); return }
        done.push('the notifications')
      }
      onSaved({ tone: 'success', title: 'FBA settings saved', description: 'They count from the next run; past runs keep their stored numbers.' })
      onClose()
    } catch {
      setError(`${head()}${UNKNOWN}`)
    } finally {
      setBusy(false)
    }
  }, [settings, form, changes, mBodies, alerts.data, alertForm, key, alertKey, onSaved, onClose])

  const days = settings && form ? formDays(form, savedDays(settings)) : null
  const whList = warehouses.data ?? []
  const saveHeld = heldReason ?? (!form ? 'Reading the settings…' : busy ? 'Saving…' : null)
  const capViews = today ? capacityViews(today) : []
  const types = markets.data ? capacityTypes(markets.data, month) : []
  const facts = alerts.data ? notifyFacts(alerts.data) : null
  const marketHeld = heldReason ?? (isOwner ? null : OWNER_ONLY)
  const setCap = (which: 'now' | 'next', market: string, type: string, v: string) => {
    const put = which === 'now' ? setCapNow : setCapNext
    put((c) => (c ? { ...c, [market]: { ...c[market], [type]: v } } : c)); setError(null)
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      sheet
      title={SETTINGS_COPY.title}
      subtitle={SETTINGS_COPY.subtitle}
      footer={(
        <>
          <span className={s.muted}>{settings ? (changes ? `${changes} ${changes === 1 ? 'change' : 'changes'} not saved` : settings.source === 'BUSINESS' ? SETTINGS_COPY.saved : SETTINGS_COPY.defaults) : ''}</span>
          <span className="grow" />
          <Button onClick={onClose}>{SETTINGS_COPY.cancel}</Button>
          <Button variant="primary" heldReason={saveHeld} onClick={() => void save()}>{SETTINGS_COPY.save}</Button>
        </>
      )}
    >
      <div className={s.stack} data-fba-settings-window>
        {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
        {note && <Banner tone="info" title="Not changed" onDismiss={() => setNote(null)}>{note}</Banner>}
        {!settings && onRetry && <ReadError thing="the FBA settings" error={settingsError} shown={false} onRetry={onRetry} />}
        {warehouses.error && <Banner tone="warning" title="Could not read the warehouses">{warehouses.error}</Banner>}
        {form && days && (
          <div className={s.windowSplit}>
            <div className={s.col}>
              <section className={s.col} aria-label="Capacity">
                <h3 className={s.h3}>{SETTINGS_COPY.capacityTitle}</h3>
                {markets.error && <Banner tone="warning" title="Could not read the markets" action={<Button size="sm" onClick={markets.reload}>Try again</Button>}>{markets.error}</Banner>}
                {!capNow && !markets.error && <Skeleton height={96} />}
                {capNow && Object.keys(capNow).length === 0 && <p className={s.muted}>No active Amazon market.</p>}
                {capNow && capNext && Object.keys(capNow).map((market) => {
                  const view = capViews.find((v) => v.market === market)
                  const box = (which: 'now' | 'next', t: string, m: string) => (
                    <span className={s.capBox}><Input
                      size="sm"
                      inputMode="decimal"
                      suffix="m³"
                      aria-label={`Amazon ${market} ${STORAGE_WORDS[t] ?? t} ${monthWords(m)} m³`}
                      value={(which === 'now' ? capNow : capNext)[market]?.[t] ?? ''}
                      placeholder="not typed"
                      readOnly={!!marketHeld}
                      title={marketHeld ?? undefined}
                      onChange={(e) => setCap(which, market, t, e.target.value)}
                    /></span>
                  )
                  return (
                    <div key={market} className={s.capGroup} data-fba-capacity={market}>
                      {Object.keys(capNow).length > 1 && <span className="nds-field-lbl">Amazon {market}</span>}
                      <SummaryTable
                        label={`Amazon ${market} capacity`}
                        columns={['Storage type', `${monthWords(month)} limit`, 'Used + booked', `${monthWords(next)} limit`]}
                        align={[undefined, 'left', 'right', 'left']}
                        stackOnPhone
                        rows={types.map((t) => ({
                          id: t,
                          cells: [STORAGE_WORDS[t] ?? t, box('now', t, month), usedBookedWords(view?.rows.find((r) => r.type === t)), box('next', t, next)],
                        }))}
                      />
                      {view?.stale && <p className={s.warn}>{view.stale}</p>}
                    </div>
                  )
                })}
                <p className={s.sub}>{SETTINGS_COPY.capacityNote}{!isOwner && ` ${OWNER_ONLY}`}</p>
              </section>

              <section className={s.col} aria-label="Seller Central terms">
                <h3 className={s.h3}>{SETTINGS_COPY.termsTitle}</h3>
                {terms && markets.data && (
                  <div className={s.group}>
                    {markets.data.markets.filter((m) => m.marketplace in terms).map((m) => (
                      <Checkbox
                        key={m.marketplace}
                        checked={terms[m.marketplace]}
                        aria-disabled={marketHeld ? true : undefined}
                        aria-description={marketHeld ?? undefined}
                        onChange={(e) => {
                          if (marketHeld) { setNote(marketHeld); return }
                          const on = e.target.checked
                          setTerms((t) => (t ? { ...t, [m.marketplace]: on } : t)); setError(null)
                        }}
                        label={<span><b>Amazon {m.marketplace}</b> · <span className={s.muted}>{termsWords(m)}</span></span>}
                      />
                    ))}
                  </div>
                )}
                <p className={s.sub}>
                  {SETTINGS_COPY.termsNote}{' '}
                  <Button size="sm" variant="link" asChild><a href={SELLER_CENTRAL} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden /> Open Seller Central</a></Button>
                </p>
              </section>

              <section className={s.col} aria-label="Run">
                <h3 className={s.h3}>{SETTINGS_COPY.runTitle}</h3>
                <div className={s.triple}>
                  <Field label="Nightly at (Rome)"><Input size="sm" value={form.runAt} placeholder={FBA_RUN_AT_DEFAULT} onChange={(e) => patch({ runAt: e.target.value })} /></Field>
                  <Field label="Ignore inbound stuck over"><Input size="sm" inputMode="numeric" suffix="d" value={form.ignoreStuckDays} onChange={(e) => patch({ ignoreStuckDays: e.target.value })} /></Field>
                  <Field label="Keep back (own floor)"><Input size="sm" inputMode="numeric" suffix="d" value={form.keepBackDays} onChange={(e) => patch({ keepBackDays: e.target.value })} /></Field>
                </div>
                <div className={s.group}>
                  <span className="nds-field-lbl">From warehouses that feed Amazon</span>
                  <div className={s.chips}>
                    {whList.map((w) => {
                      const on = form.feedLocationIds.includes(w.id)
                      return <FilterChip key={w.id} pressed={on} onClick={() => patch({ feedLocationIds: on ? form.feedLocationIds.filter((x) => x !== w.id) : [...form.feedLocationIds, w.id] })}>{w.code}</FilterChip>
                    })}
                    {warehouses.loading && whList.length === 0 && <span className={s.muted}>Reading the warehouses…</span>}
                  </div>
                  <p className={s.sub}>{form.feedLocationIds.length ? SETTINGS_COPY.feedHint : SETTINGS_COPY.feedNone}</p>
                </div>
                <DayRuler days={days} bands={false} />
                <p className={s.sub}>
                  Supply levels from the same days (one list on every page):{' '}
                  {supplyLevelsLine(days).map((l, i) => <span key={l.word}>{i > 0 && ' · '}<b>{l.word}</b>{l.rest && ` ${l.rest}`}</span>)}.
                </p>
                <Disclosure summary={SETTINGS_COPY.defaultsTitle}>
                  <div className={s.col}>
                    <div className={s.triple}>
                      <Field label="Days to Amazon"><Input size="sm" inputMode="numeric" suffix="d" value={form.daysToAmazon} onChange={(e) => patch({ daysToAmazon: e.target.value })} /></Field>
                      <Field label="Safety days"><Input size="sm" inputMode="numeric" suffix="d" value={form.safetyDays} onChange={(e) => patch({ safetyDays: e.target.value })} /></Field>
                      <Field label="Cover days"><Input size="sm" inputMode="numeric" suffix="d" value={form.targetCoverDays} onChange={(e) => patch({ targetCoverDays: e.target.value })} /></Field>
                    </div>
                    <div className={s.pair}>
                      <Field label="Max units a day" hint={SETTINGS_COPY.maxUnitsNote}><Input size="sm" inputMode="numeric" suffix="u" placeholder="no limit" value={form.maxUnitsPerRun} onChange={(e) => patch({ maxUnitsPerRun: e.target.value })} /></Field>
                      <Field label="Skip the run if FBA stock is older than" hint={SETTINGS_COPY.staleNote}><Input size="sm" inputMode="numeric" suffix="h" value={form.staleHours} onChange={(e) => patch({ staleHours: e.target.value })} /></Field>
                    </div>
                    <div className={s.pair}>
                      <Field label="Pack">
                        <Select size="sm" value={form.packMode} onChange={(e) => patch({ packMode: e.target.value as SettingsForm['packMode'] })}>
                          {FBA_PACK_OPTIONS.map((p) => <option key={p} value={p}>{PACK_WORDS[p]}</option>)}
                        </Select>
                      </Field>
                      <Field label="Rounding">
                        <Select size="sm" value={form.rounding} onChange={(e) => patch({ rounding: e.target.value as SettingsForm['rounding'] })}>
                          {FBA_ROUNDING_OPTIONS.map((r) => <option key={r} value={r}>{ROUNDING_WORDS[r]}</option>)}
                        </Select>
                      </Field>
                    </div>
                  </div>
                </Disclosure>
              </section>
            </div>

            <div className={s.col}>
              <section className={s.col} aria-label="Notifications">
                <h3 className={s.h3}>{SETTINGS_COPY.notifyTitle}</h3>
                {alerts.error && <Banner tone="warning" title="Could not read the notifications" action={<Button size="sm" onClick={alerts.reload}>Try again</Button>}>{alerts.error}</Banner>}
                {!alertForm && !alerts.error && <Skeleton height={160} />}
                {alertForm && (
                  <SummaryTable
                    label="Notifications"
                    columns={['When', 'In-app', 'E-mail', 'Webhook']}
                    align={[undefined, 'left', 'left', 'left']}
                    widths={['46%']}
                    rows={NOTIFY_ROWS.map((row) => ({
                      id: row.id,
                      cells: [row.label, ...NOTIFY_CHANNELS.map((ch) => {
                        const name = `${row.label} ${NOTIFY_CHANNEL_WORDS[ch]}`
                        if (row.kind === 'fba') {
                          return <Toggle key={ch} size="sm" checked={false} aria-label={name} aria-disabled title={FBA_EVENTS_HELD} aria-description={FBA_EVENTS_HELD} onChange={() => setNote(FBA_EVENTS_HELD)} />
                        }
                        const on = notifyOn(alertForm, row.levels, ch)
                        return (
                          <Toggle
                            key={ch}
                            size="sm"
                            checked={on}
                            aria-label={name}
                            aria-disabled={heldReason ? true : undefined}
                            onChange={(v) => { if (heldReason) { setNote(heldReason); return } setAlertForm((f) => (f ? setNotify(f, row.levels, ch, v) : f)); setError(null) }}
                          />
                        )
                      })],
                    }))}
                  />
                )}
                {facts && alerts.data && (
                  <>
                    <div className={s.triple}>
                      <Field label="Quiet hours"><Input size="sm" readOnly value={facts.quiet} /></Field>
                      <Field label="Daily digest"><Input size="sm" readOnly value={facts.digest} /></Field>
                      <Field label="E-mail to"><Input size="sm" readOnly value={facts.email} /></Field>
                    </div>
                    <Field label="Webhook URL" hint={SETTINGS_COPY.webhookHint}>
                      <Input size="sm" readOnly value={alerts.data.webhook ? maskWebhookUrl(alerts.data.webhook.url) : 'none chosen'} />
                    </Field>
                    <p className={s.sub}>{SETTINGS_COPY.quietNote(facts.digestAt)}</p>
                  </>
                )}
                <p className={s.sub}>
                  {SETTINGS_COPY.notifyMore}{' '}
                  <Button size="sm" variant="link" asChild><Link href={NOTIFICATIONS_HREF}>Open Settings › Notifications</Link></Button>
                </p>
                <p className={s.sub}>{SETTINGS_COPY.ownerOnly}</p>
              </section>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
