'use client'

/**
 * FBA home › Rules › the rule window (`?rule=new` · `?rule=<id>`, FBA v3 board F34 "Rule window per From warehouse"):
 * five short parts, top to bottom = the order the run uses.
 *
 *   1 · From where, to which markets   name, From warehouse, the market (one plan per market), which SKUs, the level
 *   2 · How much                       target cover, min / max a SKU (max ≤ the business limit), own floor, the forecast
 *   3 · Packed as                      case-packed cartons · units
 *   4 · Carrier and prep               the fixed rules every send keeps (O11): cheapest that fits, a pallet to a person,
 *                                      our own prep (an Amazon fee stops), hazmat never partnered
 *   5 · When                           nightly at the run time, the business's low-stock run, and when it proposes
 *   Test on today's data · nothing saved
 *
 * Footer: Delete rule · Test on today's data · Cancel · Save rule. Esc closes.
 * Reads: the Amazon markets, the warehouses, the catalogue's brands, the market settings (terms per market). Writes:
 * POST /api/fba/inbound/automation/rules (keyed, `sendCommand`; a new rule is made OFF by the server — a level the person
 * chose rides a PATCH right after), PATCH / DELETE …/rules/:id, POST …/rules/:id/test (nothing saved). A refusal shows
 * the server's sentence; a 409 shows it with "Load the new numbers".
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Play } from 'lucide-react'

import { Banner, Field, KeyValue, Modal } from '@/design-system/components'
import { SelectableCardGroup } from '@/design-system/components/SelectableCard'
import { Button, FilterChip, Input, Radio, RadioCard, SegmentedControl, Select, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { sendCommand, useCommandKey } from '@/lib/command-key'

import { ConflictBanner } from '../../../../_ui/AreaStates'
import { useGet } from '../useGet'
import { writeOutcome } from '../../fbaShipments'
import { RuleTestPanel } from './RuleEditorParts'
import {
  BRANDS_ROUTE, LOCATIONS_ROUTE, MARKETS_ROUTE, RULE_COPY, coverFromTarget, extraConditions, formGap, matchWords, newRuleForm, readBrands,
  readMarkets, readTest, readWarehouses, ruleAutoHeld, ruleBody, ruleForm, targetCoverText, termsNote, type Rule, type RuleForm, type TestAnswer,
} from './ruleEditorModel'
import { MARKET_SETTINGS_ROUTE, readMarketSettings, type LimitsRead } from './limitsModel'
import { ALL_LEVELS, LEVEL_WORDS, errorOf, savedDays, type FbaSettings, type Level } from './settingsModel'
import s from './rules.module.css'

type Notice = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string }

const UNKNOWN = 'The server did not answer in time. It may have saved it: look at the rules before you press again.'
const CARRIER_HELD = 'Every rule uses "Cheapest that fits" today: the carrier is not a rule setting yet.'

export default function RuleEditor({ ruleId, rule, rulesRead, settings, limits, isOwner, autoSwitch, lowStockOn, runAt, heldReason, onClose, onChanged }: {
  ruleId: string | null
  rule: Rule | null
  rulesRead: boolean
  settings: FbaSettings | null
  limits: LimitsRead | null
  isOwner: boolean
  autoSwitch: boolean
  lowStockOn: boolean
  runAt: string
  heldReason: string | null
  phone?: boolean
  onClose: () => void
  onChanged: (notice: Notice) => void
}) {
  const markets = useGet(MARKETS_ROUTE, readMarkets)
  const warehouses = useGet(LOCATIONS_ROUTE, readWarehouses)
  const brands = useGet(BRANDS_ROUTE, readBrands)
  const marketSettings = useGet(MARKET_SETTINGS_ROUTE, readMarketSettings)
  const createKey = useCommandKey()

  const [form, setForm] = useState<RuleForm | null>(null)
  const [targetText, setTargetText] = useState('')
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  const [test, setTest] = useState<TestAnswer | null>(null)

  const business = settings ? savedDays(settings) : { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 }

  // The form: the stored rule's, or a new one (market and From filled once the lists are read).
  useEffect(() => {
    if (ruleId && rule && loadedFor !== rule.updatedAt + rule.id) {
      const f = ruleForm(rule)
      setForm(f); setTargetText(targetCoverText(f, business)); setLoadedFor(rule.updatedAt + rule.id)
    }
  }, [ruleId, rule, loadedFor, business])
  useEffect(() => {
    if (ruleId || form) return
    setForm(newRuleForm({ market: '', fromId: '' }))
  }, [ruleId, form])
  useEffect(() => {
    if (ruleId || !form) return
    const m = markets.data?.[0]?.code ?? ''
    const w = warehouses.data?.[0]?.id ?? ''
    if ((!form.market && m) || (!form.fromId && w)) setForm({ ...form, market: form.market || m, fromId: form.fromId || w })
  }, [ruleId, form, markets.data, warehouses.data])

  const saved = useMemo(() => (rule ? ruleForm(rule) : null), [rule])
  const dirty = !!form && JSON.stringify(form) !== JSON.stringify(saved ?? newRuleForm({ market: form.market, fromId: form.fromId }))
  const patch = useCallback((change: Partial<RuleForm>) => { setForm((f) => (f ? { ...f, ...change } : f)); setError(null) }, [])
  const missing = !!ruleId && rulesRead && !rule

  // ── Save ──
  const save = useCallback(async () => {
    if (!form) return
    const gap = formGap(form)
    if (gap) { setError(gap); return }
    setBusy('save'); setError(null); setConflict(null)
    try {
      if (!ruleId) {
        const { response, body } = await sendCommand(createKey, `${getBackendUrl()}/api/fba/inbound/automation/rules`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ruleBody(form, 'create')),
        })
        const outcome = writeOutcome(response.status, body)
        if (response.status === 409) { setConflict(errorOf(response.status, body)); return }
        if (outcome === 'unknown') { setError(UNKNOWN); return }
        if (outcome === 'refused') { setError(errorOf(response.status, body)); return }
        const id = body && typeof body === 'object' && typeof (body as { id?: unknown }).id === 'string' ? (body as { id: string }).id : null
        // The server makes a new rule Off; the level the person chose goes on next.
        if (id && form.level !== 'OFF') {
          const res = await fetch(`${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(id)}`, {
            method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ level: form.level }),
          })
          if (!res.ok) {
            const b = await res.json().catch(() => null)
            onChanged({ tone: 'warning', title: `Rule "${form.name.trim()}" saved, but it stays Off`, description: errorOf(res.status, b) })
            onClose(); return
          }
        }
        onChanged({ tone: 'success', title: `Rule "${form.name.trim()}" saved`, description: form.level === 'OFF' ? 'It starts Off: switch it to Watch or Propose when it is ready.' : `Level ${LEVEL_WORDS[form.level]}: it counts from the next run.` })
        onClose()
        return
      }
      const res = await fetch(`${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(ruleId)}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ruleBody(form, 'update')),
      })
      const b = await res.json().catch(() => null)
      if (res.status === 409) { setConflict(errorOf(res.status, b)); return }
      if (!res.ok) { setError(errorOf(res.status, b)); return }
      onChanged({ tone: 'success', title: `Rule "${form.name.trim()}" saved`, description: 'It counts from the next run.' })
      onClose()
    } catch {
      setError(UNKNOWN)
    } finally {
      setBusy(null)
    }
  }, [form, ruleId, createKey, onChanged, onClose])

  // ── Test on today's data (the saved rule; nothing saved) ──
  const runTest = useCallback(async () => {
    if (!ruleId) return
    setBusy('test'); setError(null)
    try {
      const res = await fetch(`${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(ruleId)}/test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const b = await res.json().catch(() => null)
      const answer = res.ok ? readTest(b) : null
      if (!answer) { setError(errorOf(res.status, b)); return }
      setTest(answer)
    } catch {
      setError('The test got no answer. Nothing was saved.')
    } finally {
      setBusy(null)
    }
  }, [ruleId])

  // ── Delete (soft: its open cards expire; runs keep their history) ──
  const remove = useCallback(async () => {
    if (!ruleId || !rule) return
    setBusy('delete'); setError(null)
    try {
      const res = await fetch(`${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(ruleId)}`, { method: 'DELETE' })
      const b = await res.json().catch(() => null)
      if (!res.ok) { setError(errorOf(res.status, b)); setAskDelete(false); return }
      onChanged({ tone: 'success', title: `Rule "${rule.name}" deleted`, description: 'Its open cards expired. Its runs stay in the Run log.' })
      onClose()
    } catch {
      setError('Not sure the rule was deleted: look at the rules before you press again.')
    } finally {
      setBusy(null)
    }
  }, [ruleId, rule, onChanged, onClose])

  const title = ruleId ? (rule ? RULE_COPY.title(rule.name) : 'Rule') : RULE_COPY.newTitle
  const saveHeld = heldReason ?? (missing ? 'This rule is not there any more.' : !form ? 'Reading the rule…' : busy ? 'Saving…' : ruleId && !dirty ? 'Nothing is changed yet.' : null)
  const testHeld = heldReason ?? (!ruleId ? RULE_COPY.testNew : busy ? 'Working…' : null)
  const marketList = markets.data ?? []
  const whList = warehouses.data ?? []
  const brandList = brands.data ?? []
  const extra = rule ? extraConditions(rule.trigger) : null
  const skuLimit = limits?.limits.skuUnits ?? null
  const autoHeld = ruleAutoHeld({ isOwner, autoSwitch })
  const terms = form ? termsNote(marketSettings.data?.markets ?? null, form.market) : null
  const pack = form ? (form.packMode || settings?.fbaPackMode || 'CASE_AND_LOOSE') : 'CASE_AND_LOOSE'
  const lead = form ? `${form.daysToAmazon.trim() || business.daysToAmazon} to Amazon + ${form.safetyDays.trim() || business.safetyDays} safety + ${form.targetCoverDays.trim() || business.targetCoverDays}` : ''

  const footer = askDelete ? (
    <>
      <span className={s.muted}>Delete this rule? Its open cards expire; its runs stay in the Run log.</span>
      <span className="grow" />
      <Button onClick={() => setAskDelete(false)}>Keep the rule</Button>
      <Button variant="danger" heldReason={busy ? 'Working…' : null} onClick={() => void remove()}>Delete rule</Button>
    </>
  ) : (
    <>
      {ruleId && <Button variant="danger-outline" heldReason={heldReason ?? (missing || !rule ? 'This rule is not there.' : null)} onClick={() => setAskDelete(true)}>Delete rule</Button>}
      <span className="grow" />
      <Button heldReason={testHeld} onClick={() => void runTest()}><Play size={15} aria-hidden /> Test on today’s data</Button>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" heldReason={saveHeld} onClick={() => void save()}>Save rule</Button>
    </>
  )

  return (
    <Modal open onClose={onClose} size="xl" sheet title={title} subtitle="One From warehouse, one market a rule. Limits come from the business; a rule may only lower them." footer={footer}>
      <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); onClose() }} />
      {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
      {missing && <Banner tone="warning" title="This rule is not there">It may have been deleted. Close the window to see the rules.</Banner>}
      {[markets, warehouses, brands].some((r) => r.error) && (
        <Banner tone="warning" title="A list could not be read">{[markets.error, warehouses.error, brands.error].filter(Boolean).join(' · ')}</Banner>
      )}
      {form && (
        <div className={s.windowSplit} data-fba-rule-window>
          <div className={s.col}>
            <span className={s.h3}>1 · From where, to which markets</span>
            <div className={s.pair}>
              <Field label="Name"><Input value={form.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} /></Field>
              <Field label="From warehouse">
                <Select value={form.fromId} onChange={(e) => patch({ fromId: e.target.value })}>
                  {!whList.some((w) => w.id === form.fromId) && <option value={form.fromId}>{rule?.from.find((f) => f.id === form.fromId)?.code ?? '…'}</option>}
                  {whList.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
                </Select>
              </Field>
            </div>
            {form.moreFromIds.length > 0 && (
              <p className={s.sub}>Second From warehouse kept: {form.moreFromIds.map((id) => rule?.from.find((f) => f.id === id)?.code ?? id).join(', ')} (takes only what the first is short of).</p>
            )}
            <div className={s.group} role="group" aria-label="Market (one plan per market)">
              <span className="nds-field-lbl">Market (one plan per market)</span>
              <div className={s.chips}>
                {!marketList.some((m) => m.code === form.market) && form.market && <FilterChip pressed onClick={() => undefined}>Amazon {form.market}</FilterChip>}
                {marketList.map((m) => <FilterChip key={m.code} pressed={form.market === m.code} onClick={() => patch({ market: m.code })}>Amazon {m.code}</FilterChip>)}
                {markets.loading && marketList.length === 0 && <span className={s.muted}>Reading the markets…</span>}
              </div>
              {terms && <p className={s.sub}>{terms}</p>}
            </div>
            <div className={s.group}>
              <span className="nds-field-lbl">Which SKUs</span>
              {form.productIds.length > 0 ? (
                <span><Tag tone="neutral">{form.productIds.length} {form.productIds.length === 1 ? 'product' : 'products'} named</Tag></span>
              ) : (
                <div className={s.chips}>
                  <FilterChip pressed={form.brands.length === 0} onClick={() => patch({ brands: [] })}>Every brand</FilterChip>
                  {brandList.map((b) => {
                    const on = form.brands.some((x) => x.toLowerCase() === b.brand.toLowerCase())
                    return (
                      <FilterChip key={b.brand} pressed={on} onClick={() => patch({ brands: on ? form.brands.filter((x) => x.toLowerCase() !== b.brand.toLowerCase()) : [...form.brands, b.brand] })}>
                        {b.brand}
                      </FilterChip>
                    )
                  })}
                  {form.brands.filter((x) => !brandList.some((b) => b.brand.toLowerCase() === x.toLowerCase())).map((x) => (
                    <FilterChip key={x} pressed onClick={() => patch({ brands: form.brands.filter((y) => y !== x) })}>{x}</FilterChip>
                  ))}
                  {brands.loading && brandList.length === 0 && <span className={s.muted}>Reading the brands…</span>}
                </div>
              )}
              <p className={s.sub}>{matchWords(form, brands.data ?? null)}</p>
            </div>
            <div className={s.group}>
              <span className="nds-field-lbl">Level for this rule</span>
              <SegmentedControl
                size="sm"
                ariaLabel="Level for this rule"
                value={form.level}
                options={ALL_LEVELS.map((l: Level) => ({ value: l, label: LEVEL_WORDS[l], title: l === 'AUTO' && autoHeld ? autoHeld : undefined }))}
                onChange={(v) => patch({ level: v as Level })}
              />
              {form.level === 'AUTO' && autoHeld && <p className={s.warn}>{autoHeld} Saving it is refused.</p>}
              {!ruleId && form.level !== 'OFF' && <p className={s.sub}>A new rule is saved Off first, then set to {LEVEL_WORDS[form.level]}.</p>}
            </div>

            <span className={s.h3}>2 · How much</span>
            <div className={s.triple}>
              <Field label="Target cover" hint={lead}>
                <Input
                  size="sm"
                  inputMode="numeric"
                  suffix="d"
                  placeholder={String(business.daysToAmazon + business.safetyDays + business.targetCoverDays)}
                  value={targetText}
                  onChange={(e) => { const v = e.target.value; setTargetText(v); patch({ targetCoverDays: coverFromTarget(v, form, business) }) }}
                />
              </Field>
              <Field label="Min a SKU" hint="smaller → skip"><Input size="sm" inputMode="numeric" suffix="u" placeholder="0" value={form.minLineUnits} onChange={(e) => patch({ minLineUnits: e.target.value })} /></Field>
              <Field label="Max a SKU" hint={skuLimit !== null ? `business limit ${skuLimit}` : undefined}>
                <Input size="sm" inputMode="numeric" suffix="u" placeholder={skuLimit !== null ? String(skuLimit) : 'none'} value={form.maxUnitsPerSku} onChange={(e) => patch({ maxUnitsPerSku: e.target.value })} />
              </Field>
            </div>
            <div className={s.pair}>
              <Field label="Own floor" hint={settings ? `default ${settings.fbaKeepBackDays} d` : undefined}>
                <Input
                  size="sm"
                  inputMode="numeric"
                  suffix="d"
                  placeholder={settings ? String(settings.fbaKeepBackDays) : ''}
                  value={form.keepBackDays === null ? '' : String(form.keepBackDays)}
                  onChange={(e) => { const t = e.target.value.trim(); patch({ keepBackDays: t === '' ? null : /^\d+$/.test(t) ? Number(t) : form.keepBackDays }) }}
                />
              </Field>
              <KeyValue labelCase="sentence" items={[{ label: 'Forecast', value: 'Amazon sales, last 30 days (fixed in this version)' }]} />
            </div>
            <p className={s.sub}>Send = forecast need, then whole cartons, then <b>min(that, max)</b>; below min → nothing. Like Amazon AWD.</p>
          </div>

          <div className={s.col}>
            <span className={s.h3}>3 · Packed as</span>
            <div className={s.choiceRow} role="radiogroup" aria-label="Packed as">
              <RadioCard
                name="rule-pack"
                checked={pack !== 'LOOSE_ONLY'}
                selected={pack !== 'LOOSE_ONLY'}
                onChange={() => patch({ packMode: pack === 'CASE_ONLY' ? 'CASE_ONLY' : 'CASE_AND_LOOSE' })}
                title="Case-packed cartons"
                description="whole cartons first, then loose units in mixed cartons"
              />
              <RadioCard
                name="rule-pack"
                checked={pack === 'LOOSE_ONLY'}
                selected={pack === 'LOOSE_ONLY'}
                onChange={() => patch({ packMode: 'LOOSE_ONLY' })}
                title="Units"
                description="every unit loose, mixed cartons only"
              />
            </div>
            <p className={s.sub}>Mixed cartons by volume and weight: ≤ 63.5 cm a side, ≤ 23 kg, &ldquo;Heavy&rdquo; label above 15 kg.{!form.packMode && settings ? ' The business default.' : ''}</p>

            <span className={s.h3}>4 · Carrier and prep</span>
            <SelectableCardGroup
              label="Carrier"
              mode="single"
              value="cheapest"
              minCardWidth="9rem"
              onChange={() => undefined}
              options={[
                { id: 'parcel', title: 'Parcel', children: <span className={s.stepText}>UPS partnered · void 24 h</span>, held: CARRIER_HELD },
                { id: 'pallet', title: 'Pallet', children: <span className={s.stepText}>Kuehne+Nagel · void 1 h · a person books</span>, held: CARRIER_HELD },
                { id: 'cheapest', title: 'Cheapest that fits', children: <span className={s.stepText}>a pallet goes to a person</span> },
              ]}
            />
            <KeyValue
              columns={2}
              labelCase="sentence"
              items={[
                { label: 'Prep owner', value: <>Us (no fee)<span className={s.stepText}>Amazon prep = a fee → stops</span></> },
                { label: 'Hazmat SKUs', value: <>Own carrier, by a person<span className={s.stepText}>never partnered in the EU</span></> },
              ]}
            />

            <span className={s.h3}>5 · When</span>
            <p className={s.fixedLine}><Check size={14} aria-hidden /> <span><b>Nightly</b> at {runAt} Rome</span></p>
            <p className={s.fixedLine}>
              <Tag tone={lowStockOn ? 'success' : 'neutral'}>{lowStockOn ? 'On' : 'Off'}</Tag>
              <span><b>On low stock</b>: a SKU that turns Low or Critical runs alone within 15 min{lowStockOn ? '' : ' (the business’s low-stock run is off)'}</span>
            </p>
            <fieldset className={s.group}>
              <legend className="nds-field-lbl">Proposes when</legend>
              <Radio name="rule-trigger" checked={form.trigger === 'reorder'} onChange={() => patch({ trigger: 'reorder' })} label="At the reorder point (Low or Critical)" />
              <span className={s.inlineField}>
                <Radio name="rule-trigger" checked={form.trigger === 'cover'} onChange={() => patch({ trigger: 'cover' })} label="Cover at or below" />
                <Input size="sm" className={s.tiny} fieldClassName={s.tinyField} inputMode="numeric" aria-label="Cover days" suffix="d" value={form.coverDays} onFocus={() => patch({ trigger: 'cover' })} onChange={(e) => patch({ coverDays: e.target.value, trigger: 'cover' })} />
              </span>
              <span className={s.inlineField}>
                <Radio name="rule-trigger" checked={form.trigger === 'units'} onChange={() => patch({ trigger: 'units' })} label="Units at Amazon at or below" />
                <Input size="sm" className={s.tiny} fieldClassName={s.tinyField} inputMode="numeric" aria-label="Units at Amazon" suffix="u" value={form.units} onFocus={() => patch({ trigger: 'units' })} onChange={(e) => patch({ units: e.target.value, trigger: 'units' })} />
              </span>
              {extra && <p className={s.sub}>{extra}</p>}
            </fieldset>
            <RuleTestPanel answer={test} market={form.market} isNew={!ruleId} dirty={dirty} busy={busy === 'test'} />
          </div>
        </div>
      )}
    </Modal>
  )
}
