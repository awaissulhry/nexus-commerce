'use client'

/**
 * Outbound › Shipping rules › the editor (`?rule=<id|new>`; board O30bRuleEditor), a centred modal.
 *
 *   Name* · Description
 *   When the order has   Channel (ticks) · Market · Ships to · Order total from / up to · Prime · Order lines from / up
 *                        to · Order tag (any of) · Weight from / up to · Hazmat · SKUs (any / all) · SKU list
 *   Then                 Carrier · Service · Hold for review · Label extras (signature, insurance, insured up to,
 *                        packaging, extra label) · Use these for the next shipments
 *   Foot                 Cancel · Save rule
 *
 * A save reads the rule again first and writes only what the person changed (ruleForm.saveBody): an untouched field and
 * a key the form has no field for keep what Nexus has. A refused save keeps the form and says why; no answer says the
 * change may have been saved. Closing with changes asks first (Keep editing / Discard changes).
 */
import { useCallback, useEffect, useState } from 'react'
import { Banner, Field, Modal, MultiSelect } from '@/design-system/components'
import { Button, Checkbox, Input, Select } from '@/design-system/primitives'
import { createRule, patchRule, readRules, readSendcloudServices } from './rulesApi'
import {
  DISCARD, EXTRAS_WORDS, FIELD_ORDER, HAZMAT_OPTIONS, NO_TAGS, PRIME_OPTIONS, SKU_MODE_OPTIONS, TAG_HINT, USE_EXTRAS, WHEN_HINT,
  bottomPriority, carrierOptions, channelChecks, editorSubtitle, editorTitle, formErrors, goneProblem, hasExtras, isDirty,
  notReadProblem, saveBody, saveProblem, savedNotice, serviceCountry, serviceHint, serviceMissing, serviceOptions, tagOptions, tagsPicked, toForm, useExtrasHint, type FormErrors, type RuleForm, type SaveProblem,
} from './ruleForm'
import { needsPermission } from '../../../_lib/heldWords'
import { errorWords, type Notice, type RuleTag, type ShippingRule } from './rulesModel'
import s from './rules.module.css'

export interface RuleEditorProps {
  /** The rule to edit; null for a new one. */
  rule: ShippingRule | null
  /** The list on screen (a new rule's place when Nexus cannot be read just before the save). */
  rules: readonly ShippingRule[]
  /** The tags of the business, by name. */
  tags: readonly RuleTag[]
  onClose: () => void
  onSaved: (notice: Notice) => void
  /** The list must be read again (the rule is gone, or a save got no answer). */
  onReload: () => void
}

const id = (k: keyof RuleForm) => `sr-${k}`

export function RuleEditor({ rule, rules, tags, onClose, onSaved, onReload }: RuleEditorProps) {
  const isNew = !rule
  // The form as it opened: what "changed" means for the save and for the question on close (a re-read of the list
  // while the editor is open does not move it).
  const [start] = useState(() => toForm(rule))
  const [form, setForm] = useState<RuleForm>(start)
  const [errors, setErrors] = useState<FormErrors>({})
  const [problem, setProblem] = useState<SaveProblem | null>(null)
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false)

  // The Service select's list: Sendcloud's services to the rule's ship-to country, read live when the editor opens and
  // again when that country changes.
  const [services, setServices] = useState<{ names: string[] } | { error: string } | null>(null)
  const country = serviceCountry(form.dest)
  useEffect(() => {
    const c = new AbortController()
    setServices(null)
    readSendcloudServices(country, c.signal)
      .then((a) => {
        const items = a.ok && Array.isArray(a.body?.items) ? a.body.items : null
        setServices(items
          ? { names: items.map((x) => (typeof x?.name === 'string' ? x.name : '')).filter(Boolean) }
          : { error: a.status === 403 ? needsPermission('Manage carriers', "see Sendcloud's services") : errorWords(a.status, a.body, 'read') })
      })
      .catch(() => { if (!c.signal.aborted) setServices({ error: 'Nexus did not answer.' }) })
    return () => c.abort()
  }, [country])

  const listed = form.carrier === 'SENDCLOUD' && services && 'names' in services ? services.names : null

  const set = useCallback(<K extends keyof RuleForm>(k: K, v: RuleForm[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e))
  }, [])
  const text = (k: keyof RuleForm) => ({
    id: id(k),
    value: form[k] as string,
    onChange: (e: { target: { value: string } }) => set(k, e.target.value as never),
  })

  const requestClose = useCallback(() => {
    if (saving) return
    if (isDirty(form, start)) setAsking(true)
    else onClose()
  }, [saving, form, start, onClose])

  const save = useCallback(async () => {
    const e = formErrors(form)
    if (Object.values(e).some(Boolean)) {
      setErrors(e)
      const first = FIELD_ORDER.find((k) => e[k])
      if (first) window.requestAnimationFrame(() => document.getElementById(id(first))?.focus())
      return
    }
    setSaving(true)
    setProblem(null)
    try {
      const read = await readRules()
      if (isNew) {
        const list = read.ok && read.body ? read.body.items ?? [] : rules
        const a = await createRule({ ...saveBody(form, start, null), priority: bottomPriority(list), isActive: true })
        if (a.ok) return onSaved(savedNotice(true))
        const p = saveProblem(a.status, a.body, true)
        setProblem(p)
        if (p.unsure) onReload()
        return
      }
      if (!read.ok || !read.body) return setProblem(notReadProblem(errorWords(read.status, read.body, 'read')))
      const stored = (read.body.items ?? []).find((r) => r.id === rule.id)
      if (!stored) { setProblem(goneProblem); onReload(); return }
      const a = await patchRule(rule.id, saveBody(form, start, stored))
      if (a.ok) return onSaved(savedNotice(false))
      const p = saveProblem(a.status, a.body, false)
      setProblem(p)
      if (p.unsure || p.gone) onReload()
    } finally {
      setSaving(false)
    }
  }, [form, start, isNew, rule, rules, onSaved, onReload])

  const checks = channelChecks(form.ch)
  return (
    <>
      <Modal
        open
        size="lg"
        sheet
        onClose={requestClose}
        title={editorTitle(isNew)}
        subtitle={editorSubtitle(isNew)}
        busy={saving}
        closeHeld={saving ? 'This window can close once Nexus answers the save.' : null}
        footer={(
          <>
            <Button onClick={requestClose} heldReason={saving ? 'Saving…' : null}>Cancel</Button>
            <Button variant="primary" onClick={() => void save()} heldReason={saving ? 'Saving…' : !isNew && !isDirty(form, start) ? 'Nothing is changed yet.' : null}>Save rule</Button>
          </>
        )}
      >
        <div className={s.form} data-rule-editor="">
          {problem && <Banner tone="danger" title={problem.title}>{problem.description}</Banner>}
          <div className={s.g2}>
            <Field label="Name" required error={errors.name}>
              <Input {...text('name')} data-autofocus placeholder="e.g. Small parcels IT" />
            </Field>
            <Field label="Description">
              <Input {...text('description')} placeholder="Why the rule exists" />
            </Field>
          </div>

          <section className={s.sec} aria-labelledby="sr-when">
            <h4 className={s.secH} id="sr-when">When the order has</h4>
            <p className={s.p}>{WHEN_HINT}</p>
            <div className="nds-field-w" role="group" aria-labelledby="sr-ch-l">
              <span className="nds-field-lbl" id="sr-ch-l">Channel</span>
              <div className={s.checks}>
                {checks.map((c) => (
                  <Checkbox key={c.k} label={c.w} checked={!!form.ch[c.k]} onChange={(e) => set('ch', { ...form.ch, [c.k]: e.target.checked })} />
                ))}
              </div>
            </div>
            <div className={s.g2}>
              <Field label="Market" hint="Channel market codes, comma between">
                <Input {...text('mk')} placeholder="e.g. IT, DE" />
              </Field>
              <Field label="Ships to (country)" hint="Country codes of the ship-to address">
                <Input {...text('dest')} placeholder="e.g. IT, SM" />
              </Field>
            </div>
            <div className={s.g3}>
              <Field label="Order total from" error={errors.totMin}>
                <Input {...text('totMin')} inputMode="decimal" prefix="€" />
              </Field>
              <Field label="Order total up to" error={errors.totMax}>
                <Input {...text('totMax')} inputMode="decimal" prefix="€" />
              </Field>
              <Field label="Prime" hint="Amazon orders only">
                <Select id={id('prime')} value={form.prime} onChange={(e) => set('prime', e.target.value as RuleForm['prime'])}>
                  {PRIME_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </Select>
              </Field>
            </div>
            <div className={s.g3}>
              <Field label="Order lines from" error={errors.itMin}>
                <Input {...text('itMin')} inputMode="numeric" />
              </Field>
              <Field label="Order lines up to" error={errors.itMax}>
                <Input {...text('itMax')} inputMode="numeric" />
              </Field>
              <Field label="Order tag" hint={TAG_HINT} htmlFor={id('tags')}>
                <MultiSelect
                  id={id('tags')}
                  options={tagOptions(tags, form.tags)}
                  value={form.tags}
                  onChange={(next) => set('tags', next)}
                  placeholder="Any order"
                  formatLabel={(v) => tagsPicked(tags, v)}
                  heldReason={tags.length === 0 && form.tags.length === 0 ? NO_TAGS : null}
                />
              </Field>
            </div>
            <div className={s.g3}>
              <Field label="Weight from" error={errors.wMin}>
                <Input {...text('wMin')} inputMode="decimal" suffix="g" />
              </Field>
              <Field label="Weight up to" error={errors.wMax}>
                <Input {...text('wMax')} inputMode="decimal" suffix="g" />
              </Field>
              <Field label="Hazmat">
                <Select id={id('hazmat')} value={form.hazmat} onChange={(e) => set('hazmat', e.target.value as RuleForm['hazmat'])}>
                  {HAZMAT_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </Select>
              </Field>
            </div>
            <div className={s.g2}>
              <Field label="SKUs">
                <Select id={id('skuMode')} value={form.skuMode} onChange={(e) => set('skuMode', e.target.value as RuleForm['skuMode'])}>
                  {SKU_MODE_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </Select>
              </Field>
              <Field label="SKU list" hint="Comma between; capitals do not matter">
                <Input {...text('skus')} placeholder="JACKET-BLK-M, JACKET-BLK-L" />
              </Field>
            </div>
          </section>

          <section className={s.sec} aria-labelledby="sr-then">
            <h4 className={s.secH} id="sr-then">Then</h4>
            <div className={s.g2}>
              <Field label="Carrier">
                <Select id={id('carrier')} value={form.carrier} onChange={(e) => set('carrier', e.target.value)}>
                  {carrierOptions(start.carrier).map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </Select>
              </Field>
              <Field label="Service" hint={serviceHint(form.carrier !== 'SENDCLOUD' ? 'other' : !services ? 'reading' : 'error' in services ? services.error : 'read', serviceMissing(listed, form.service) ? { country } : undefined)}>
                <Select id={id('service')} value={form.service} onChange={(e) => set('service', e.target.value)}>
                  {serviceOptions(listed, form.service).map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </Select>
              </Field>
            </div>
            <Checkbox label="Hold the shipment for review (a person releases it)" checked={form.hold} onChange={(e) => set('hold', e.target.checked)} />
            <div className={s.later}>
              <div className={s.laterH}><b>Label extras</b></div>
              <p className={s.p}>{EXTRAS_WORDS}</p>
              <div className={s.checks}>
                <Checkbox label="Signature on delivery" checked={form.sig} onChange={(e) => set('sig', e.target.checked)} />
                <Checkbox label="Insurance" checked={form.ins} onChange={(e) => set('ins', e.target.checked)} />
              </div>
              <div className={s.g3}>
                <Field label="Insured up to" error={errors.insAmt}>
                  <Input {...text('insAmt')} inputMode="decimal" prefix="€" />
                </Field>
                <Field label="Packaging">
                  <Input {...text('pack')} placeholder="No packaging" />
                </Field>
                <Field label="Extra label">
                  <Input {...text('label')} placeholder="e.g. Fragile" />
                </Field>
              </div>
              <Checkbox label={USE_EXTRAS} checked={form.useExtras} onChange={(e) => set('useExtras', e.target.checked)} />
              {hasExtras(form) && useExtrasHint(rule, form.useExtras) && <p className={s.p}>{useExtrasHint(rule, form.useExtras)}</p>}
            </div>
          </section>
        </div>
      </Modal>

      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title={DISCARD.title}
        footer={(
          <>
            <Button onClick={() => setAsking(false)}>{DISCARD.keep}</Button>
            <Button variant="danger" onClick={() => { setAsking(false); onClose() }}>{DISCARD.discard}</Button>
          </>
        )}
      >
        <p className={s.p}>{isNew ? DISCARD.newBody : DISCARD.editBody}</p>
      </Modal>
    </>
  )
}
