'use client'

/**
 * FBA home › Rules › the rule window (`?rule=new` · `?rule=<id>`, board F02FbaRuleEditor bottom; spec P2 §B4): one page,
 * four short parts — which market, From and SKUs, and when it proposes (left); the days with the ruler that follows them,
 * pack and caps, and the test (right). Footer: Delete rule · Test on today's data · Cancel · Save rule. Esc closes.
 *
 * Reads: the Amazon markets, the warehouses, the catalogue's brands. Writes: POST /api/fba/inbound/automation/rules
 * (keyed, `sendCommand`; a new rule is made OFF by the server — a level the person chose rides a PATCH right after),
 * PATCH / DELETE …/rules/:id, POST …/rules/:id/test (nothing saved). A refusal shows the server's sentence.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Play } from 'lucide-react'

import { Banner, Field, Modal } from '@/design-system/components'
import { Button, FilterChip, Input, Radio, SegmentedControl, Select, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { sendCommand, useCommandKey } from '@/lib/command-key'

import { useGet } from '../useGet'
import { writeOutcome } from '../../fbaShipments'
import { RuleTestPanel } from './RuleEditorParts'
import {
  BRANDS_ROUTE, LOCATIONS_ROUTE, MARKETS_ROUTE, RULE_COPY, extraConditions, formGap, matchWords, newRuleForm, readBrands, readMarkets,
  readTest, readWarehouses, ruleBody, ruleForm, type Rule, type RuleForm, type TestAnswer,
} from './ruleEditorModel'
import { DayRuler } from './SettingsParts'
import {
  FBA_PACK_OPTIONS, FBA_ROUNDING_OPTIONS, LEVELS, LEVEL_WORDS, PACK_WORDS, ROUNDING_WORDS, errorOf, formDays, savedDays, type FbaSettings, type Level,
} from './settingsModel'
import s from './rules.module.css'

type Notice = { tone: 'success' | 'info' | 'warning' | 'danger'; title: string; description?: string }

const UNKNOWN = 'The server did not answer in time. It may have saved it: look at the rules before you press again.'

export default function RuleEditor({ ruleId, rule, rulesRead, settings, runAt, heldReason, onClose, onChanged }: {
  ruleId: string | null
  rule: Rule | null
  rulesRead: boolean
  settings: FbaSettings | null
  runAt: string
  heldReason: string | null
  phone?: boolean
  onClose: () => void
  onChanged: (notice: Notice) => void
}) {
  const markets = useGet(MARKETS_ROUTE, readMarkets)
  const warehouses = useGet(LOCATIONS_ROUTE, readWarehouses)
  const brands = useGet(BRANDS_ROUTE, readBrands)
  const createKey = useCommandKey()

  const [form, setForm] = useState<RuleForm | null>(null)
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | null>(null)
  const [askDelete, setAskDelete] = useState(false)
  const [test, setTest] = useState<TestAnswer | null>(null)

  // The form: the stored rule's, or a new one (market and From filled once the lists are read).
  useEffect(() => {
    if (ruleId && rule && loadedFor !== rule.updatedAt + rule.id) { setForm(ruleForm(rule)); setLoadedFor(rule.updatedAt + rule.id) }
  }, [ruleId, rule, loadedFor])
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

  const business = settings ? savedDays(settings) : { daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35 }
  const days = form ? formDays(form, business) : business
  const missing = !!ruleId && rulesRead && !rule

  // ── Save ──
  const save = useCallback(async () => {
    if (!form) return
    const gap = formGap(form)
    if (gap) { setError(gap); return }
    setBusy('save'); setError(null)
    try {
      if (!ruleId) {
        const { response, body } = await sendCommand(createKey, `${getBackendUrl()}/api/fba/inbound/automation/rules`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ruleBody(form, 'create')),
        })
        const outcome = writeOutcome(response.status, body)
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
        onChanged({ tone: 'success', title: `Rule "${form.name.trim()}" saved`, description: form.level === 'OFF' ? 'It starts Off: switch it to Observe or Propose when it is ready.' : `Level ${LEVEL_WORDS[form.level]}: it counts from the next run.` })
        onClose()
        return
      }
      const res = await fetch(`${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(ruleId)}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ruleBody(form, 'update')),
      })
      const b = await res.json().catch(() => null)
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
  const saveHeld = heldReason ?? (missing ? 'This rule is not there any more.' : !form ? 'Reading the rule…' : busy ? 'Saving…' : null)
  const testHeld = heldReason ?? (!ruleId ? RULE_COPY.testNew : busy ? 'Working…' : null)
  const marketList = markets.data ?? []
  const whList = warehouses.data ?? []
  const brandList = brands.data ?? []
  const extra = rule ? extraConditions(rule.trigger) : null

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
    <Modal open onClose={onClose} size="xl" title={title} subtitle={RULE_COPY.subtitle(runAt)} footer={footer}>
      {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
      {missing && <Banner tone="warning" title="This rule is not there">It may have been deleted. Close the window to see the rules.</Banner>}
      {[markets, warehouses, brands].some((r) => r.error) && (
        <Banner tone="warning" title="A list could not be read">{[markets.error, warehouses.error, brands.error].filter(Boolean).join(' · ')}</Banner>
      )}
      {form && (
        <div className={s.windowSplit}>
          <div className={s.col}>
            <Field label="Name"><Input value={form.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} /></Field>
            <div className={s.pair}>
              <Field label="Market">
                <Select value={form.market} onChange={(e) => patch({ market: e.target.value })}>
                  {!marketList.some((m) => m.code === form.market) && <option value={form.market}>{form.market ? `Amazon ${form.market}` : '…'}</option>}
                  {marketList.map((m) => <option key={m.code} value={m.code}>{`Amazon ${m.code}`}</option>)}
                </Select>
              </Field>
              <Field label="From (first)">
                <Select value={form.fromId} onChange={(e) => patch({ fromId: e.target.value })}>
                  {!whList.some((w) => w.id === form.fromId) && <option value={form.fromId}>{rule?.from.find((f) => f.id === form.fromId)?.code ?? '…'}</option>}
                  {whList.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
                </Select>
              </Field>
            </div>
            {form.moreFromIds.length > 0 && (
              <p className={s.sub}>Second From warehouse kept: {form.moreFromIds.map((id) => rule?.from.find((f) => f.id === id)?.code ?? id).join(', ')} (takes only what the first is short of).</p>
            )}
            <div className={s.group}>
              <span className="nds-field-lbl">Level</span>
              <SegmentedControl size="sm" ariaLabel="Rule level" value={form.level} options={LEVELS.map((l: Level) => ({ value: l, label: LEVEL_WORDS[l] }))} onChange={(v) => patch({ level: v as Level })} />
              {!ruleId && form.level !== 'OFF' && <p className={s.sub}>A new rule is saved Off first, then set to {LEVEL_WORDS[form.level]}.</p>}
            </div>
            <div className={s.group}>
              <span className="nds-field-lbl">Which SKUs</span>
              {form.productIds.length > 0 ? (
                <span><Tag tone="neutral">{form.productIds.length} {form.productIds.length === 1 ? 'product' : 'products'} named</Tag></span>
              ) : (
                <div className={s.chips}>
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
              <p className={s.sub}>{matchWords(form, brands.data ?? null)}{form.brands.length === 0 && form.productIds.length === 0 ? ' — no brand chosen: the rule covers the whole business' : ''}</p>
            </div>
            <fieldset className={s.group}>
              <legend className="nds-field-lbl">Proposes when</legend>
              <Radio name="rule-trigger" checked={form.trigger === 'reorder'} onChange={() => patch({ trigger: 'reorder' })} label="At the reorder point (Reorder, High or Critical)" />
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
          </div>

          <div className={s.col}>
            <div className={s.triple}>
              <Field label="Days to Amazon" hint={`default ${business.daysToAmazon}`}>
                <Input size="sm" inputMode="numeric" suffix="d" placeholder={String(business.daysToAmazon)} value={form.daysToAmazon} onChange={(e) => patch({ daysToAmazon: e.target.value })} />
              </Field>
              <Field label="Safety days" hint={`default ${business.safetyDays}`}>
                <Input size="sm" inputMode="numeric" suffix="d" placeholder={String(business.safetyDays)} value={form.safetyDays} onChange={(e) => patch({ safetyDays: e.target.value })} />
              </Field>
              <Field label="Cover days" hint={`default ${business.targetCoverDays}`}>
                <Input size="sm" inputMode="numeric" suffix="d" placeholder={String(business.targetCoverDays)} value={form.targetCoverDays} onChange={(e) => patch({ targetCoverDays: e.target.value })} />
              </Field>
            </div>
            <DayRuler days={days} />
            <p className={s.sub}>{RULE_COPY.emptyDays}</p>
            <div className={s.pair}>
              <Field label="Pack">
                <Select value={form.packMode} onChange={(e) => patch({ packMode: e.target.value as RuleForm['packMode'] })}>
                  <option value="">{settings ? `Default (${PACK_WORDS[settings.fbaPackMode]})` : 'Default'}</option>
                  {FBA_PACK_OPTIONS.map((p) => <option key={p} value={p}>{PACK_WORDS[p]}</option>)}
                </Select>
              </Field>
              <Field label="Rounding">
                <Select value={form.rounding} onChange={(e) => patch({ rounding: e.target.value as RuleForm['rounding'] })}>
                  <option value="">{settings ? `Default (${ROUNDING_WORDS[settings.fbaRounding]})` : 'Default'}</option>
                  {FBA_ROUNDING_OPTIONS.map((r) => <option key={r} value={r}>{ROUNDING_WORDS[r]}</option>)}
                </Select>
              </Field>
            </div>
            <div className={s.triple}>
              <Field label="Max a SKU"><Input size="sm" inputMode="numeric" suffix="u" placeholder="none" value={form.maxUnitsPerSku} onChange={(e) => patch({ maxUnitsPerSku: e.target.value })} /></Field>
              <Field label="Smallest line"><Input size="sm" inputMode="numeric" suffix="u" placeholder="none" value={form.minLineUnits} onChange={(e) => patch({ minLineUnits: e.target.value })} /></Field>
              <Field label="Smallest card"><Input size="sm" inputMode="numeric" suffix="u" placeholder="none" value={form.minDraftUnits} onChange={(e) => patch({ minDraftUnits: e.target.value })} /></Field>
            </div>
            <RuleTestPanel answer={test} market={form.market} isNew={!ruleId} dirty={dirty} busy={busy === 'test'} />
          </div>
        </div>
      )}
    </Modal>
  )
}
