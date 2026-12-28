'use client'

/**
 * Rules › Automation — "New rule" / "Edit rule · <name>" (board R14): name, trigger, the conditions picked from lists,
 * then (action, supplier, notify), most runs a day, most € a run, dry run. The JSON stays readable under "Show as JSON".
 *
 * Footer: Delete rule… (left, edit only) · Test on today's data (the rule as it stands here, not saved: DraftTest) · Cancel · Save rule.
 */
import { useRef, useState, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { Disclosure, Field, Modal } from '@/design-system/components'
import { Button, Input, Select, Toggle } from '@/design-system/primitives'
import {
  ACTION_KINDS, FIELDS, OPS, STRATEGIES, TRIGGERS, emptyRuleForm, formOf, ruleBody, ruleErrors,
  type AutoRule, type Ceiling, type ConditionRow, type RuleForm,
} from './automationModel'
import { DraftTest } from './DraftTest'
import s from './rules.module.css'

export interface RuleModalProps {
  rule: AutoRule | null
  /** The level of all rules: what a rule may do at most. */
  ceiling?: Ceiling
  heldReason: string | null
  busy: boolean
  error: string | null
  /** A 409 banner drawn inside the form (the server's sentence + Load the new numbers). */
  conflict?: ReactNode
  onClose: () => void
  onSave: (form: RuleForm) => void
  onDelete: (rule: AutoRule) => void
}

export function RuleModal({ rule, ceiling = 'AUTO', heldReason, busy, error, conflict, onClose, onSave, onDelete }: RuleModalProps) {
  const [form, setForm] = useState<RuleForm>(() => (rule ? formOf(rule) : emptyRuleForm()))
  const [tried, setTried] = useState(false)
  const [testing, setTesting] = useState(false)
  const testButton = useRef<HTMLButtonElement>(null)
  const errors = ruleErrors(form)
  const shown = tried ? errors : {}
  const set = <K extends keyof RuleForm>(k: K, v: RuleForm[K]) => setForm(f => ({ ...f, [k]: v }))
  const setCond = (i: number, patch: Partial<ConditionRow>) => setForm(f => ({ ...f, conditions: f.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) }))
  const held = heldReason ?? (busy ? 'Saving…' : null)
  const save = () => {
    setTried(true)
    if (Object.keys(errors).length) return
    onSave(form)
  }
  /** What is not right is said at its field, as at Save: then nothing is asked. */
  const test = () => {
    setTried(true)
    if (!Object.keys(errors).length) setTesting(true)
  }
  const knownField = (k: string) => FIELDS.some(f => f.value === k)

  return (
    <>
      <Modal
        open
        size="xl"
        onClose={onClose}
        busy={busy}
        title={rule ? `Edit rule · ${rule.name}` : 'New rule'}
        subtitle="Saved rules run at the next check. A Draft PO never leaves Nexus by itself."
        footer={(
          <div className={s.footerSplit}>
            {rule ? <Button variant="danger-outline" heldReason={held} onClick={() => onDelete(rule)}>Delete rule…</Button> : <span />}
            <span className={s.actions}>
              <Button ref={testButton} heldReason={held} onClick={test}>Test on today&apos;s data</Button>
              <Button onClick={onClose}>Cancel</Button>
              <Button variant="primary" heldReason={held} onClick={save}>Save rule</Button>
            </span>
          </div>
        )}
      >
        <div className={s.formStack}>
          {conflict}
          <div className={s.formGrid}>
            <div className={s.formStack}>
              <Field label="Name" error={shown.name} htmlFor="rule-name">
                <Input id="rule-name" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Stockout emergency" />
              </Field>
              <Field label="Trigger" error={shown.trigger} htmlFor="rule-trigger">
                <Select id="rule-trigger" value={form.trigger} onChange={e => set('trigger', e.target.value)}>
                  {!TRIGGERS.some(t => t.value === form.trigger) && <option value={form.trigger}>{form.trigger}</option>}
                  {TRIGGERS.filter(t => !t.never || t.value === form.trigger).map(t => <option key={t.value} value={t.value}>{t.form}</option>)}
                </Select>
              </Field>
              <Field label="When all of these are true" error={shown.conditions}>
                <div className={s.formStack}>
                  {form.conditions.length === 0 && <p className={s.muted}>No condition: the rule acts on every trigger.</p>}
                  {form.conditions.map((c, i) => (
                    <div key={i} className={s.condition}>
                      <Select size="sm" aria-label={`Condition ${i + 1}: fact`} value={c.field} onChange={e => setCond(i, { field: e.target.value })}>
                        {!knownField(c.field) && <option value={c.field}>{c.field || 'Pick a fact'}</option>}
                        {FIELDS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                      </Select>
                      <Select size="sm" aria-label={`Condition ${i + 1}: test`} value={c.op} onChange={e => setCond(i, { op: e.target.value })}>
                        {OPS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </Select>
                      <Input size="sm" aria-label={`Condition ${i + 1}: value`} value={c.value} disabled={c.op === 'exists'} onChange={e => setCond(i, { value: e.target.value })} placeholder={c.op === 'in' ? 'A, B' : ''} />
                      <Button size="sm" variant="quiet" className="icon" aria-label={`Remove condition ${i + 1}`} onClick={() => setForm(f => ({ ...f, conditions: f.conditions.filter((_, j) => j !== i) }))}><X size={14} aria-hidden /></Button>
                    </div>
                  ))}
                  <span>
                    <Button size="sm" variant="link" onClick={() => setForm(f => ({ ...f, conditions: [...f.conditions, { field: FIELDS[0]!.value, op: 'lte', value: '' }] }))}>
                      <Plus size={13} aria-hidden /> Add a condition
                    </Button>
                  </span>
                </div>
              </Field>
              <Field label="Description" htmlFor="rule-description">
                <Input id="rule-description" value={form.description} onChange={e => set('description', e.target.value)} placeholder="Why the rule exists" />
              </Field>
            </div>
            <div className={s.formStack}>
              <Field label="Then">
                <div className={s.row}>
                  <Select aria-label="Action" value={form.action} onChange={e => set('action', e.target.value)}>
                    {!ACTION_KINDS.some(a => a.value === form.action) && <option value={form.action}>{form.action}</option>}
                    {ACTION_KINDS.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
                  </Select>
                  {form.action === 'create_po' && (
                    <Select aria-label="Which supplier" value={form.strategy} onChange={e => set('strategy', e.target.value)}>
                      {STRATEGIES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
                    </Select>
                  )}
                  <Select aria-label="Notify" value={form.notify ? 'yes' : 'no'} onChange={e => set('notify', e.target.value === 'yes')}>
                    <option value="yes">Notify operators</option>
                    <option value="no">No notice</option>
                  </Select>
                </div>
              </Field>
              <div className={s.two}>
                <Field label="Most runs a day" error={shown.maxPerDay} htmlFor="rule-per-day">
                  <Input id="rule-per-day" inputMode="numeric" value={form.maxPerDay} onChange={e => set('maxPerDay', e.target.value)} />
                </Field>
                <Field label="Most € a run" error={shown.maxEuros} htmlFor="rule-max-eur">
                  <Input id="rule-max-eur" inputMode="numeric" value={form.maxEuros} onChange={e => set('maxEuros', e.target.value)} suffix="€" />
                </Field>
              </div>
              <Field label="Dry run" hint="On: the rule writes down what it would do, and does nothing. Off: it acts only when its own level is Auto too; Nexus allows that after 14 days and 10 runs, and Claude turns it up.">
                <Toggle checked={form.dryRun} aria-label="Dry run" onChange={v => set('dryRun', v)} />
              </Field>
              <p className={s.muted}>Conditions and actions are picked from lists (no JSON). The JSON stays readable under &quot;Show as JSON&quot; for support.</p>
              <Disclosure summary="Show as JSON">
                <pre className={`${s.mono} ${s.json}`}>{JSON.stringify({ conditions: ruleBody(form, rule ?? undefined).conditions, actions: ruleBody(form, rule ?? undefined).actions }, null, 2)}</pre>
              </Disclosure>
            </div>
          </div>
          {error && <p className={s.bad} role="alert">{error}</p>}
        </div>
      </Modal>
      {testing && <DraftTest form={form} rule={rule} ceiling={ceiling} returnFocusTo={() => testButton.current} onClose={() => setTesting(false)} />}
    </>
  )
}
