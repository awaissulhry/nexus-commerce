'use client'

/**
 * FBA home › FBA settings (`?view=rules&rule=settings`, board F07FbaSettings — a window, opened from the header's
 * automation menu or "Edit in Settings" on Rules). Esc closes.
 *
 *   left   How we compute (business defaults): days to Amazon · safety · cover, the day ruler and bands that follow
 *          them, keep back, pack, rounding, and what is fixed in this version
 *   right  Automation: the level for this business (Off · Observe · Propose, "Send by itself" LOCKED), run at (Rome),
 *          max units a day, the warehouses that may feed Amazon, ignore inbound stuck over, skip the run when the FBA
 *          stock read is older than, and the server's daily-run switch (read only)
 *   foot   saved for this business / defaults · Cancel · Save settings
 *
 * Save = PUT /api/fba/inbound/settings (keyed, `sendCommand`) with only what changed; the server checks every range and
 * its sentence is shown on a refusal. The level moves through the Rules view's own door (`onLevel`: a raise asks first,
 * then PUT …/automation/level with `confirm: true`), at once — it is the business's switch, not one of these numbers.
 */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

import { Banner, EmptyState, Field, Modal } from '@/design-system/components'
import { Button, FilterChip, Input, Select, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { sendCommand, useCommandKey } from '@/lib/command-key'

import { statusTone } from '../../../_ui/statusTone'
import { serverSwitchWords } from '../fbaLevel'
import { useGet } from '../useGet'
import { writeOutcome } from '../../fbaShipments'
import { LOCATIONS_ROUTE, readWarehouses } from './ruleEditorModel'
import { serverRunOn, type AutomationRead } from './rulesModel'
import { DayRuler, LevelControl } from './SettingsParts'
import {
  FBA_PACK_OPTIONS, FBA_ROUNDING_OPTIONS, PACK_WORDS, ROUNDING_WORDS, SETTINGS_COPY, errorOf, formDays, savedDays, settingsBody, settingsForm,
  type FbaSettings, type Level, type SettingsForm,
} from './settingsModel'
import s from './rules.module.css'

type Notice = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string }

export default function FbaSettingsWindow({ settings, settingsError, onRetry, automation, heldReason, onLevel, onClose, onSaved }: {
  settings: FbaSettings | null
  settingsError: string | null
  /** Read the settings again (the window's own Try again when nothing is shown yet). */
  onRetry?: () => void
  automation: AutomationRead | null
  heldReason: string | null
  onLevel: (level: Level) => void
  onClose: () => void
  onSaved: (notice: Notice) => void
}) {
  const warehouses = useGet(LOCATIONS_ROUTE, readWarehouses)
  const key = useCommandKey()
  const [form, setForm] = useState<SettingsForm | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (settings && !form) setForm(settingsForm(settings)) }, [settings, form])
  const patch = useCallback((change: Partial<SettingsForm>) => { setForm((f) => (f ? { ...f, ...change } : f)); setError(null) }, [])

  const body = settings && form ? settingsBody(settings, form) : {}
  const changes = Object.keys(body).length

  const save = useCallback(async () => {
    if (!settings || !form) return
    const b = settingsBody(settings, form)
    if (Object.keys(b).length === 0) { onClose(); return }
    setBusy(true); setError(null)
    try {
      const { response, body: answer } = await sendCommand(key, `${getBackendUrl()}/api/fba/inbound/settings`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
      })
      const outcome = writeOutcome(response.status, answer)
      if (outcome === 'unknown') { setError('The server did not answer in time. It may have saved them: close and look before you save again.'); return }
      if (outcome === 'refused') { setError(errorOf(response.status, answer)); return }
      onSaved({ tone: 'success', title: 'FBA settings saved', description: 'They count from the next run; past runs keep their stored numbers.' })
      onClose()
    } catch {
      setError('The server did not answer. It may have saved them: close and look before you save again.')
    } finally {
      setBusy(false)
    }
  }, [settings, form, key, onSaved, onClose])

  const days = settings && form ? formDays(form, savedDays(settings)) : null
  const whList = warehouses.data ?? []
  const saveHeld = heldReason ?? (!form ? 'Reading the settings…' : busy ? 'Saving…' : null)

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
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
      {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
      {!settings && settingsError && (
        <EmptyState
          icon={<AlertTriangle size={20} aria-hidden />}
          title="Could not read the FBA settings"
          description={`${settingsError} Nothing was changed.`}
          action={onRetry ? <Button size="sm" onClick={onRetry}><RotateCcw size={14} aria-hidden /> Try again</Button> : undefined}
        />
      )}
      {warehouses.error && <Banner tone="warning" title="Could not read the warehouses">{warehouses.error}</Banner>}
      {form && days && (
        <div className={s.windowSplit}>
          <div className={s.col}>
            <h3 className={s.h3}>{SETTINGS_COPY.compute}</h3>
            <div className={s.triple}>
              <Field label="Days to Amazon"><Input size="sm" inputMode="numeric" suffix="d" value={form.daysToAmazon} onChange={(e) => patch({ daysToAmazon: e.target.value })} /></Field>
              <Field label="Safety days"><Input size="sm" inputMode="numeric" suffix="d" value={form.safetyDays} onChange={(e) => patch({ safetyDays: e.target.value })} /></Field>
              <Field label="Cover days"><Input size="sm" inputMode="numeric" suffix="d" value={form.targetCoverDays} onChange={(e) => patch({ targetCoverDays: e.target.value })} /></Field>
            </div>
            <DayRuler days={days} />
            <div className={s.keepRow}>
              <Field label="Keep back for our own shop" hint="days of own sales">
                <Input size="sm" inputMode="numeric" suffix="d" value={form.keepBackDays} onChange={(e) => patch({ keepBackDays: e.target.value })} />
              </Field>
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
            <p className={s.sub}>{SETTINGS_COPY.fixed}</p>
          </div>

          <div className={s.col}>
            <h3 className={s.h3}>{SETTINGS_COPY.automation}</h3>
            <div className={s.group}>
              <span className="nds-field-lbl">{SETTINGS_COPY.levelLabel}</span>
              <LevelControl label={SETTINGS_COPY.levelLabel} value={automation?.chosen ?? 'OFF'} onChange={onLevel} heldReason={heldReason ?? (automation ? null : 'Reading the level…')} />
              <p className={s.sub}>{SETTINGS_COPY.levelHint}</p>
            </div>
            <div className={s.pair}>
              <Field label="Run at (Rome)" hint="once a day"><Input size="sm" value={form.runAt} placeholder="06:30" onChange={(e) => patch({ runAt: e.target.value })} /></Field>
              <Field label="Max units a day" hint="all cards of a day together"><Input size="sm" inputMode="numeric" suffix="u" placeholder="no limit" value={form.maxUnitsPerRun} onChange={(e) => patch({ maxUnitsPerRun: e.target.value })} /></Field>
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
            <div className={s.pair}>
              <Field label="Ignore inbound stuck over" hint="that SKU is skipped"><Input size="sm" inputMode="numeric" suffix="d" value={form.ignoreStuckDays} onChange={(e) => patch({ ignoreStuckDays: e.target.value })} /></Field>
              <Field label="Skip the run if FBA stock is older than" hint="the whole run is skipped"><Input size="sm" inputMode="numeric" suffix="h" value={form.staleHours} onChange={(e) => patch({ staleHours: e.target.value })} /></Field>
            </div>
            <div className={s.group}>
              <span className="nds-field-lbl">Daily run on this server</span>
              <span className={s.inline}>
                {automation ? <Tag tone={serverRunOn(automation) ? 'success' : statusTone('Off')}>{serverRunOn(automation) ? 'On' : 'Off'}</Tag> : '—'}
                <span className={s.muted}>{SETTINGS_COPY.serverRun}{automation && serverSwitchWords(automation.ceiling) ? ` — ${serverSwitchWords(automation.ceiling)}` : ''}</span>
              </span>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
