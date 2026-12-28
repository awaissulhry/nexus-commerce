'use client'

/**
 * Bulk operations › Automation › the rule editor (AUTO-2, board Automation-editor): `/bulk-operations/automation/<id>`,
 * `new` for a new rule. The DS Builder in page mode: Name · When · If · Then · Limits, the live side (Try it, Last runs)
 * and the save bar (⌘S, a warning before leaving with unsaved changes).
 *
 * - If: "Every time" or "Only when…" the DS RuleBuilder's conditions (a stored tree it cannot draw is kept, in words).
 * - Then: the ordered steps (DS OrderedList, ends held). A price or stock step waits for approval by default; turning
 *   "Wait for approval" off asks first and the server records who did it (bulk-rule-save.ts).
 * - Save and "Wait for approval" need 'Price edit' for a rule that changes prices (held, with the reason).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, FlaskConical, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Menu, OrderedList, ToastProvider, useActionConfirm, useToast } from '@/design-system/components'
import { Builder, EditModeBar, type BuilderSection } from '@/design-system/patterns'
import { RuleBuilder, ruleHeldReason, RULE_BUILDER_LABELS } from '@/design-system/patterns/RuleBuilder'
import { Button, Input, NumberStepper, RadioCard, SegmentedControl, Skeleton, Toggle, ToolbarButton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { BulkOperationsFrame } from '../../_shell/BulkOperationsFrame'
import { readRule, readTemplates, saveRule } from '../automationApi'
import { NOT_LIVE, PRICE_RIGHT, PRICE_RULE_HELD, conditionWords, triggerHeld } from '../automationModel'
import { AUTOMATION_HREF, ruleHref } from '../editorHref'
import {
  NEW_RULE_FORM,
  PRICE_SWITCH_HELD,
  STEP_KINDS,
  TRIGGERS,
  agoWords,
  approvalBanner,
  approvalOffQuestion,
  changedFields,
  editorSubtitle,
  everyTimeWords,
  fieldsOf,
  formFromRule,
  ifSubtitle,
  newRowId,
  newStep,
  ruleBody,
  ruleChanges,
  saveHeld,
  triggerOf,
  unsavedWords,
  leaveQuestion,
  type RuleForm,
  type StepForm,
  type StoredRule,
  type TemplateRow,
  type Trigger,
} from './ruleForm'
import { StepBody } from './StepBody'
import { TryCard } from './TryCard'
import s from './editor.module.css'

export const NEW_RULE_ID = 'new'

export function RuleEditorClient({ id }: { id: string }) {
  return (
    <ToastProvider>
      {/* A new rule saved becomes its own page: a fresh editor, not the new one's state. */}
      <RuleEditor key={id} id={id} />
    </ToastProvider>
  )
}

function RuleEditor({ id }: { id: string }) {
  const isNew = id === NEW_RULE_ID
  const router = useRouter()
  const { status, has } = useAuth()
  const canPrice = status !== 'authed' || has(PRICE_RIGHT)
  const { toast } = useToast()
  const confirm = useActionConfirm()

  const [templates, setTemplates] = useState<TemplateRow[]>([])
  const [saved, setSaved] = useState<StoredRule | null>(null)
  const [loadError, setLoadError] = useState<{ error: string; status: number } | null>(null)
  const [initial, setInitial] = useState<RuleForm | null>(isNew ? NEW_RULE_FORM : null)
  const [form, setForm] = useState<RuleForm>(NEW_RULE_FORM)
  const [tryTick, setTryTick] = useState(0)

  useEffect(() => {
    let alive = true
    void (async () => {
      const t = await readTemplates()
      const list = t.ok ? t.value : []
      if (!alive) return
      setTemplates(list)
      if (isNew) return
      const r = await readRule(id)
      if (!alive) return
      if (!r.ok) return setLoadError({ error: r.error, status: r.status })
      const f = formFromRule(r.value, list)
      setSaved(r.value)
      setInitial(f)
      setForm(f)
    })()
    return () => { alive = false }
  }, [id, isNew])

  const update = useCallback((patch: Partial<RuleForm>) => setForm((f) => ({ ...f, ...patch })), [])
  const setStep = useCallback((next: StepForm) => setForm((f) => ({ ...f, steps: f.steps.map((x) => (x.key === next.key ? next : x)) })), [])

  const fields = fieldsOf(form.trigger)
  const changes = ruleChanges(form, templates)
  const live = changes.prices || changes.stock
  const body = useMemo(() => ruleBody(form, templates), [form, templates])
  const conditionHeld = ruleHeldReason(form.draft, fields, RULE_BUILDER_LABELS)
  const count = initial ? changedFields(initial, form, templates).length : 0
  const [saving, setSaving] = useState(false)
  const held = saveHeld(form, { canPrice, conditionHeld, templates }) ?? (saving ? 'Saving…' : null)

  const save = useCallback(async () => {
    if (saveHeld(form, { canPrice, conditionHeld, templates })) return
    setSaving(true)
    const r = await saveRule(isNew ? null : id, ruleBody(form, templates))
    setSaving(false)
    if (!r.ok) return toast(r.error, 'danger')
    toast(isNew ? `“${r.value.name}” saved${r.value.enabled ? ' and on' : ' (off)'}` : 'Saved — the next run uses the new rule', 'success')
    if (isNew) {
      setInitial(form)
      router.replace(ruleHref(r.value.id))
      return
    }
    const next = formFromRule(r.value, templates)
    setSaved(r.value)
    setInitial(next)
    setForm(next)
  }, [form, canPrice, conditionHeld, templates, isNew, id, toast, router])
  const discard = useCallback(() => { if (initial) setForm(initial) }, [initial])

  // A link on this page (Back to rules, breadcrumb, sidebar) asks first while there are unsaved
  // changes. The save bar's own `beforeunload` covers closing the tab and typing a new address.
  const leaving = useRef(false)
  useEffect(() => {
    if (count === 0) return
    const onClick = (event: MouseEvent) => {
      if (leaving.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest('a')
      const href = anchor?.getAttribute('href')
      if (!anchor || !href || href.startsWith('#') || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return
      if (new URL(anchor.href, window.location.href).origin !== window.location.origin) return
      event.preventDefault()
      event.stopPropagation()
      void (async () => {
        if (!(await confirm.ask(leaveQuestion(count)))) return
        leaving.current = true
        anchor.click()
        leaving.current = false
      })()
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [count, confirm])

  // "Wait for approval": off asks first (the server records who turned it off).
  const setApproval = useCallback(async (on: boolean) => {
    if (on) return update({ approval: true })
    const q = approvalOffQuestion(changes)
    const ok = await confirm.ask({ level: 'confirm', title: q.title, consequences: q.consequences, confirmLabel: q.confirmLabel })
    if (ok) update({ approval: false })
  }, [changes, confirm, update])

  const turnOnHeld = form.enabled ? null : triggerHeld(form.trigger) ? 'Choose what starts the rule first' : changes.prices && !canPrice ? PRICE_RULE_HELD : null

  if (loadError) {
    return (
      <BulkOperationsFrame title="Rule" actions={<BackLink />}>
        <EmptyState
          title={loadError.status === 404 ? 'This rule does not exist' : 'The rule did not load'}
          description={loadError.status === 404 ? 'It may have been deleted.' : loadError.error}
          action={<Button asChild size="sm" variant="primary"><Link href={AUTOMATION_HREF}>Back to rules</Link></Button>}
        />
      </BulkOperationsFrame>
    )
  }
  if (!initial) {
    return (
      <BulkOperationsFrame title="Rule" actions={<BackLink />}>
        <div className={s.loading}><Skeleton height={48} /><Skeleton height={160} /><Skeleton height={160} /></div>
      </BulkOperationsFrame>
    )
  }

  const banner = approvalBanner(form.approval, changes)
  const sections: BuilderSection[] = [
    {
      id: 'name',
      label: 'Name',
      title: 'Name',
      content: (
        <div className={s.fields}>
          <p className={s.hint}>Only your team sees the name and description</p>
          <Field label="Rule name" required htmlFor="r-name">
            <Input id="r-name" value={form.name} onChange={(e) => update({ name: e.target.value })} placeholder="e.g. Helmets: round prices to .90" maxLength={120} />
          </Field>
          <Field label="Description" htmlFor="r-desc">
            <Input id="r-desc" value={form.description} onChange={(e) => update({ description: e.target.value })} maxLength={300} />
          </Field>
        </div>
      ),
    },
    {
      id: 'when',
      label: 'When',
      title: 'When',
      content: (
        <div className={s.fields}>
          <p className={s.hint}>What starts the rule</p>
          {triggerHeld(form.trigger) && <Banner tone="warning" title="This rule never ran">When it was made, Nexus could not count failed jobs. Choose “Many bulk jobs fail” again, look at the steps, save, and switch it on.</Banner>}
          <div className={s.radios} role="radiogroup" aria-label="What starts the rule">
            {TRIGGERS.map((t) => (
              <RadioCard
                key={t.id}
                name="r-trigger"
                title={t.title}
                description={t.desc}
                checked={form.trigger === t.id}
                selected={form.trigger === t.id}
                onChange={() => update({ trigger: t.id as Trigger, draft: { combinator: form.draft.combinator, rows: [] }, keptConditions: null, ifMode: fieldsOf(t.id).length ? form.ifMode : 'every' })}
              />
            ))}
          </div>
        </div>
      ),
    },
    {
      id: 'if',
      label: 'If',
      title: 'If',
      content: (
        <div className={s.fields}>
          <p className={s.hint}>{ifSubtitle(form.trigger)}</p>
          {form.keptConditions != null ? (
            <Banner tone="neutral" title="Conditions kept as saved">
              {conditionWords(form.keptConditions)}. This page cannot draw them; they stay as they are when you save.
              <div><Button size="sm" variant="link" inline onClick={() => update({ keptConditions: null, ifMode: 'every' })}>Start the conditions again</Button></div>
            </Banner>
          ) : fields.length === 0 ? (
            triggerHeld(form.trigger) ? null : <p>{everyTimeWords(form.trigger)}</p>
          ) : (
            <>
              <Field label="Run">
                <SegmentedControl
                  size="sm"
                  ariaLabel="Run"
                  options={[{ value: 'every', label: 'Every time' }, { value: 'only', label: 'Only when…' }]}
                  value={form.ifMode}
                  onChange={(v) => update({ ifMode: v as 'every' | 'only', draft: v === 'only' && form.draft.rows.length === 0 ? { ...form.draft, rows: [{ id: newRowId(), field: null, operator: null, value: null }] } : form.draft })}
                />
              </Field>
              {form.ifMode === 'every'
                ? <p>{everyTimeWords(form.trigger)}</p>
                : <RuleBuilder
                    label="Conditions"
                    fields={fields}
                    value={form.draft}
                    onChange={(draft) => update({ draft })}
                    lead={`The rule runs when ${triggerOf(form.trigger).words} and`}
                  />}
            </>
          )}
        </div>
      ),
    },
    {
      id: 'then',
      label: 'Then',
      title: 'Then',
      content: (
        <div className={s.fields}>
          <p className={s.hint}>What the rule does, in this order</p>
          {live && (
            <Banner tone={banner.tone} title={banner.title}>
              {banner.desc}
              <label className={s.switchRow}>
                <Toggle
                  size="sm"
                  checked={form.approval}
                  aria-label="Wait for approval"
                  aria-disabled={canPrice ? undefined : true}
                  aria-description={canPrice ? undefined : PRICE_SWITCH_HELD}
                  title={canPrice ? undefined : PRICE_SWITCH_HELD}
                  onChange={(next) => { if (canPrice) void setApproval(next) }}
                />
                <span>Wait for approval</span>
              </label>
            </Banner>
          )}
          <OrderedList
            label="What the rule does, in this order"
            items={form.steps.map((x) => x.key)}
            onChange={(keys) => update({ steps: keys.map((k) => form.steps.find((x) => x.key === k)!).filter(Boolean) })}
            itemLabel={(k) => `action ${form.steps.findIndex((x) => x.key === k) + 1}`}
            draggable={false}
            holdEnds
            renderItem={(k) => {
              const index = form.steps.findIndex((x) => x.key === k)
              return <StepBody step={form.steps[index]} index={index} templates={templates} onChange={setStep} />
            }}
            renderTrailing={(k, index) => {
              const only = form.steps.length === 1
              return (
                <ToolbarButton
                  label={`Remove action ${index + 1}`}
                  icon={<Trash2 size={16} />}
                  tone="danger"
                  aria-disabled={only ? true : undefined}
                  aria-description={only ? 'A rule needs at least one action' : undefined}
                  description={only ? 'A rule needs at least one action' : undefined}
                  onClick={() => { if (!only) update({ steps: form.steps.filter((x) => x.key !== k) }) }}
                />
              )
            }}
          />
          <div>
            <Menu
              label={<><Plus size={13} aria-hidden /> Add an action</>}
              triggerProps={{ className: 'nds-btn sm' }}
              items={STEP_KINDS.map((kind) => ({ id: kind.type, label: kind.name, description: kind.desc, onSelect: () => update({ steps: [...form.steps, newStep(kind.type)] }) }))}
            />
          </div>
        </div>
      ),
    },
    {
      id: 'limits',
      label: 'Limits',
      title: 'Limits',
      content: (
        <div className={s.fields}>
          <p className={s.hint}>How often it may run, and whether it may change anything</p>
          <Field label="Daily cap" hint="A run past the cap is skipped and shows as “Over the daily cap” in Runs. Empty = no cap.">
            <div className={s.inline}>
              <NumberStepper size="sm" value={form.cap ?? ''} min={1} onChange={(n) => update({ cap: Number.isFinite(n) ? n : null })} suffix="runs a day" decrementLabel="One run fewer a day" incrementLabel="One run more a day" />
              <Button size="sm" variant="link" inline heldReason={form.cap == null ? 'There is no cap now' : null} onClick={() => update({ cap: null })}>No cap</Button>
            </div>
          </Field>
          <label className={s.switchRow}>
            <Toggle size="sm" checked={form.dryRun} aria-label="Dry run only" onChange={(next) => update({ dryRun: next })} />
            <span>Dry run only</span>
          </label>
          <p className={s.hint}>On: each run records what it would change in Runs, and changes nothing.</p>
          {!form.dryRun && saved?.autonomyLevel !== 'AUTO' && <Banner tone="info" title="It still changes nothing">{NOT_LIVE}</Banner>}
        </div>
      ),
    },
  ]

  const footer = (
    <EditModeBar
      message={count > 0 ? unsavedWords(count) : isNew ? 'New rule — not saved yet' : 'No unsaved changes'}
      count={count}
      onDiscard={isNew ? () => router.push(AUTOMATION_HREF) : discard}
      onApply={() => void save()}
      applyLabel="Save rule"
      busy={saving}
      applyHeldReason={held ?? (count === 0 && !isNew ? 'Nothing changed yet.' : null)}
      saveShortcut
    />
  )

  return (
    <BulkOperationsFrame
      title={form.name.trim() || (isNew ? 'New rule' : saved?.name ?? 'Rule')}
      subtitle={editorSubtitle(form, changes, isNew, agoWords(saved?.updatedAt))}
      actions={(
        <div className={s.headerActions}>
          <label className={s.switchRow}>
            <Toggle
              size="sm"
              checked={form.enabled}
              aria-label={form.enabled ? 'Rule is on' : 'Rule is off'}
              aria-disabled={turnOnHeld ? true : undefined}
              aria-description={turnOnHeld ?? undefined}
              title={turnOnHeld ?? undefined}
              onChange={(next) => { if (!turnOnHeld) update({ enabled: next }) }}
            />
            <span>{form.enabled ? 'Rule is on' : 'Rule is off'}</span>
          </label>
          <Button size="sm" onClick={() => setTryTick((n) => n + 1)}><FlaskConical size={13} aria-hidden /> Try it</Button>
          <BackLink />
        </div>
      )}
    >
      <Builder
        mode="page"
        sections={sections}
        aside={<TryCard form={form} body={body} live={live} ruleId={isNew ? null : id} tryTick={tryTick} />}
        asideLabel="Try it and last runs"
        footer={footer}
        navLabel="Rule sections"
      />
      {confirm.element}
    </BulkOperationsFrame>
  )
}

function BackLink() {
  return <Button asChild size="sm" variant="ghost"><Link href={AUTOMATION_HREF}><ArrowLeft size={13} aria-hidden /> Back to rules</Link></Button>
}
