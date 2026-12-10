'use client'

// O.16 — Shipping rules: the LEGACY editor and test, kept until ov2/rules-editor-test (plan U14 PR 2) replaces them with
// the DS editor (board O30bRuleEditor) and the test modal (O30cRuleTest). The list is the new DS screen
// (`_rules/RulesScreen.tsx`); it opens these from the address: `?rule=<id|new>` → RuleEditModal, `?test=1` →
// SimulatorModal. Delete this file in that PR.

import { useState } from 'react'
import '@/design-system/styles/tokens.css'
import '@/design-system/styles/components.css'
import { Listbox } from '@/design-system/components/Listbox'
import { Check, X, FlaskConical, ArrowRight } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { useTranslations } from '@/lib/i18n/use-translations'
import { getBackendUrl } from '@/lib/backend-url'

interface RuleConditions {
  channel?: string[]
  marketplace?: string[]
  destinationCountry?: string[]
  weightGramsMin?: number
  weightGramsMax?: number
  orderTotalCentsMin?: number
  orderTotalCentsMax?: number
  itemCountMin?: number
  itemCountMax?: number
  isPrime?: boolean
  hasHazmat?: boolean
}

interface RuleActions {
  preferCarrierCode?: string
  preferServiceCode?: string
  requireSignature?: boolean
  requireInsurance?: boolean
  insuranceCents?: number
  packagingId?: string
  holdForReview?: boolean
  addLabel?: string
}

export interface ShippingRule {
  id: string
  name: string
  description: string | null
  priority: number
  isActive: boolean
  conditions: RuleConditions
  actions: RuleActions
  lastFiredAt: string | null
  triggerCount: number
  createdAt?: string
  updatedAt?: string
}

/** What this editor has no field for (market, totals, lines, hazmat, SKUs, insured value, packaging, label) is kept as it
 *  was: a save here must never wipe what the new list shows. */
function keep<T extends object>(stored: T | undefined, own: readonly string[]): Partial<T> {
  return Object.fromEntries(Object.entries(stored ?? {}).filter(([k]) => !own.includes(k))) as Partial<T>
}
const OWN_CONDITIONS = ['channel', 'destinationCountry', 'weightGramsMin', 'weightGramsMax', 'isPrime']
const OWN_ACTIONS = ['preferCarrierCode', 'preferServiceCode', 'requireSignature', 'requireInsurance', 'holdForReview']

const CARRIER_OPTIONS = [
  'SENDCLOUD', 'AMAZON_BUY_SHIPPING', 'BRT', 'POSTE', 'GLS', 'SDA',
  'TNT', 'DHL', 'UPS', 'FEDEX', 'DPD', 'CHRONOPOST',
]
const CHANNEL_OPTIONS = ['AMAZON', 'EBAY', 'SHOPIFY', 'WOOCOMMERCE', 'ETSY', 'MANUAL']

// ── Edit modal ─────────────────────────────────────────────────────────
export function RuleEditModal({
  rule,
  onClose,
  onSaved,
}: {
  rule: ShippingRule | null
  onClose: () => void
  onSaved: () => void
}) {
  const { toast } = useToast()
  const isNew = !rule
  const [name, setName] = useState(rule?.name ?? '')
  const [description, setDescription] = useState(rule?.description ?? '')
  const [priority, setPriority] = useState(String(rule?.priority ?? 100))
  const [isActive, setIsActive] = useState(rule?.isActive ?? true)
  const [channel, setChannel] = useState((rule?.conditions.channel ?? []).join(','))
  const [destCountry, setDestCountry] = useState((rule?.conditions.destinationCountry ?? []).join(','))
  const [weightMin, setWeightMin] = useState(String(rule?.conditions.weightGramsMin ?? ''))
  const [weightMax, setWeightMax] = useState(String(rule?.conditions.weightGramsMax ?? ''))
  const [isPrime, setIsPrime] = useState<'any' | 'yes' | 'no'>(
    rule?.conditions.isPrime === true ? 'yes' : rule?.conditions.isPrime === false ? 'no' : 'any',
  )
  const [carrier, setCarrier] = useState(rule?.actions.preferCarrierCode ?? '')
  const [service, setService] = useState(rule?.actions.preferServiceCode ?? '')
  const [requireSig, setRequireSig] = useState(rule?.actions.requireSignature ?? false)
  const [requireIns, setRequireIns] = useState(rule?.actions.requireInsurance ?? false)
  const [holdReview, setHoldReview] = useState(rule?.actions.holdForReview ?? false)
  const [saving, setSaving] = useState(false)

  const splitCsv = (s: string) =>
    s.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean)

  const submit = async () => {
    if (!name.trim()) { toast.error('Name is required'); return }
    setSaving(true)
    const payload = {
      name: name.trim(),
      description: description.trim() || null,
      priority: Number(priority) || 100,
      isActive,
      conditions: {
        ...keep(rule?.conditions, OWN_CONDITIONS),
        ...(channel ? { channel: splitCsv(channel) } : {}),
        ...(destCountry ? { destinationCountry: splitCsv(destCountry) } : {}),
        ...(weightMin ? { weightGramsMin: Number(weightMin) } : {}),
        ...(weightMax ? { weightGramsMax: Number(weightMax) } : {}),
        ...(isPrime === 'yes' ? { isPrime: true } : isPrime === 'no' ? { isPrime: false } : {}),
      },
      actions: {
        ...keep(rule?.actions, OWN_ACTIONS),
        ...(carrier ? { preferCarrierCode: carrier } : {}),
        ...(service ? { preferServiceCode: service } : {}),
        ...(requireSig ? { requireSignature: true } : {}),
        ...(requireIns ? { requireInsurance: true } : {}),
        ...(holdReview ? { holdForReview: true } : {}),
      },
    }
    try {
      const url = isNew
        ? `${getBackendUrl()}/api/fulfillment/shipping-rules`
        : `${getBackendUrl()}/api/fulfillment/shipping-rules/${rule!.id}`
      const res = await fetch(url, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        toast.error(err.error ?? 'Save failed')
        return
      }
      toast.success(isNew ? 'Rule created' : 'Rule updated')
      onSaved()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/30 flex justify-end" onClick={onClose} role="dialog" aria-modal="true">
      <div className="w-full max-w-[640px] bg-white dark:bg-slate-900 shadow-2xl border-l border-default dark:border-slate-700 flex flex-col h-full" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 px-5 py-4 border-b border-default dark:border-slate-700">
          <div className="flex-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{isNew ? 'New shipping rule' : 'Edit rule'}</h2>
            <div className="text-sm text-slate-500 dark:text-slate-400">WHEN conditions match → THEN actions apply</div>
          </div>
          <button onClick={onClose} className="h-8 w-8 inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 rounded">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <Section title="Identity">
            <Field label="Name" required>
              <input value={name} onChange={(e) => setName(e.target.value)} className="px-3 h-9 text-md border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full" placeholder='e.g. "Heavy IT → DHL"' />
            </Field>
            <Field label="Description (optional)">
              <input value={description} onChange={(e) => setDescription(e.target.value)} className="px-3 h-9 text-md border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Priority (lower = first)">
                <input type="number" value={priority} onChange={(e) => setPriority(e.target.value)} className="px-3 h-9 text-md tabular-nums border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full" />
              </Field>
              <Field label="Active">
                <label className="inline-flex items-center gap-2 h-9 text-md">
                  <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
                  <span className="text-slate-700 dark:text-slate-300">{isActive ? 'enabled' : 'disabled'}</span>
                </label>
              </Field>
            </div>
          </Section>

          <Section title="When (conditions)">
            <Field label="Channel (comma list — empty = any)">
              <input value={channel} onChange={(e) => setChannel(e.target.value)} placeholder={CHANNEL_OPTIONS.join(', ')} className="px-3 h-9 text-md border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full font-mono" />
            </Field>
            <Field label="Destination country (comma ISO-2 — empty = any)">
              <input value={destCountry} onChange={(e) => setDestCountry(e.target.value)} placeholder="IT, DE, FR" className="px-3 h-9 text-md border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full font-mono" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Weight min (grams)">
                <input type="number" value={weightMin} onChange={(e) => setWeightMin(e.target.value)} className="px-3 h-9 text-md tabular-nums border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full" />
              </Field>
              <Field label="Weight max (grams)">
                <input type="number" value={weightMax} onChange={(e) => setWeightMax(e.target.value)} className="px-3 h-9 text-md tabular-nums border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full" />
              </Field>
            </div>
            <Field label="Amazon Prime">
              <Listbox value={isPrime} onChange={(v) => setIsPrime(v as any)} ariaLabel="Amazon Prime"
                options={[
                  { value: 'any', label: 'any' },
                  { value: 'yes', label: 'Prime only' },
                  { value: 'no', label: 'non-Prime only' },
                ]} />
            </Field>
          </Section>

          <Section title="Then (actions)">
            <Field label="Prefer carrier">
              <Listbox value={carrier} onChange={setCarrier} ariaLabel="Prefer carrier" className="w-full"
                options={[{ value: '', label: '— no override —' }, ...CARRIER_OPTIONS.map((c) => ({ value: c, label: c }))]} />
            </Field>
            <Field label="Prefer service code (optional)">
              <input value={service} onChange={(e) => setService(e.target.value)} placeholder="e.g. STANDARD or BRT_BUSINESS" className="px-3 h-9 text-md border border-slate-300 dark:border-slate-600 rounded outline-none focus:border-blue-500 w-full font-mono" />
            </Field>
            <div className="space-y-1.5">
              <label className="inline-flex items-center gap-2 text-md text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={requireSig} onChange={(e) => setRequireSig(e.target.checked)} />
                Require signature
              </label>
              <label className="inline-flex items-center gap-2 text-md text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={requireIns} onChange={(e) => setRequireIns(e.target.checked)} />
                Require insurance
              </label>
              <label className="inline-flex items-center gap-2 text-md text-slate-700 dark:text-slate-300">
                <input type="checkbox" checked={holdReview} onChange={(e) => setHoldReview(e.target.checked)} />
                Hold for manual review
              </label>
            </div>
          </Section>
        </div>
        <div className="flex items-center gap-2 px-5 py-3 border-t border-default dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
          <button onClick={submit} disabled={saving} className="h-9 px-4 text-md bg-blue-600 dark:bg-blue-700 text-white rounded hover:bg-blue-700 dark:hover:bg-blue-600 disabled:opacity-50 inline-flex items-center gap-1.5">
            {isNew ? 'Create rule' : 'Save changes'}
          </button>
          <button onClick={onClose} className="h-9 px-3 text-md text-slate-700 dark:text-slate-300 hover:bg-white border border-default dark:border-slate-700 rounded">
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">{title}</div>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function Field({ label, children, required = false }: { label: string; children: React.ReactNode; required?: boolean }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {label}
        {required && <span className="text-rose-500 ml-0.5">*</span>}
      </span>
      {children}
    </label>
  )
}

// O.57 — simulator modal. Operator constructs a hypothetical order
// context; backend walks active rules in priority order + returns
// the first match plus the full trace so operator can see "rule X
// matched, but rule Y at higher priority would have shadowed it".
export function SimulatorModal({ onClose }: { onClose: () => void }) {
  const { toast } = useToast()
  const { t } = useTranslations()
  const [channel, setChannel] = useState<string>('AMAZON')
  const [destinationCountry, setDestinationCountry] = useState<string>('IT')
  const [weightGrams, setWeightGrams] = useState<string>('1500')
  const [orderTotalCents, setOrderTotalCents] = useState<string>('9900')
  const [itemCount, setItemCount] = useState<string>('1')
  const [isPrime, setIsPrime] = useState<'any' | 'yes' | 'no'>('any')
  const [running, setRunning] = useState(false)
  type SimResult = {
    matchedRule: { ruleId: string; ruleName: string; priority: number; actions: Record<string, unknown> } | null
    trace: Array<{ ruleId: string; ruleName: string; priority: number; matched: boolean }>
    rulesEvaluated: number
  }
  const [result, setResult] = useState<SimResult | null>(null)

  const run = async () => {
    setRunning(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/shipping-rules/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: {
            channel,
            destinationCountry: destinationCountry || null,
            weightGrams: weightGrams ? Number(weightGrams) : null,
            orderTotalCents: orderTotalCents ? Number(orderTotalCents) : null,
            itemCount: itemCount ? Number(itemCount) : 1,
            isPrime: isPrime === 'yes' ? true : isPrime === 'no' ? false : null,
            hasHazmat: false,
            skus: [],
          },
        }),
      })
      const out = await res.json()
      if (!res.ok) {
        toast.error(out.error ?? t('common.error'))
        return
      }
      setResult(out)
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="fixed inset-0 z-40 bg-slate-900/30 flex justify-end" onClick={onClose} role="dialog" aria-modal="true">
      <div className="w-full max-w-[640px] bg-white dark:bg-slate-900 shadow-2xl border-l border-default dark:border-slate-700 flex flex-col h-full" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3 px-5 py-4 border-b border-default dark:border-slate-700">
          <div className="flex-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
              <FlaskConical size={16} /> {t('rules.simulator.title')}
            </h2>
            <div className="text-sm text-slate-500 dark:text-slate-400">{t('rules.simulator.subtitle')}</div>
          </div>
          <button onClick={onClose} className="h-8 w-8 inline-flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 rounded">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <Section title={t('rules.simulator.contextSection')}>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('rules.field.channel')}>
                <Listbox value={channel} onChange={setChannel} ariaLabel={t('rules.field.channel')}
                  options={[
                    { value: 'AMAZON', label: 'AMAZON' },
                    { value: 'EBAY', label: 'EBAY' },
                    { value: 'SHOPIFY', label: 'SHOPIFY' },
                  ]} />
              </Field>
              <Field label={t('rules.field.country')}>
                <input value={destinationCountry} onChange={(e) => setDestinationCountry(e.target.value.toUpperCase())} maxLength={2} className="px-3 h-9 text-md border border-slate-300 dark:border-slate-600 rounded font-mono" />
              </Field>
              <Field label={t('rules.field.weightMin').replace(' min', '')}>
                <input type="number" value={weightGrams} onChange={(e) => setWeightGrams(e.target.value)} className="px-3 h-9 text-md tabular-nums border border-slate-300 dark:border-slate-600 rounded" />
              </Field>
              <Field label={t('rules.simulator.orderTotalCents')}>
                <input type="number" value={orderTotalCents} onChange={(e) => setOrderTotalCents(e.target.value)} className="px-3 h-9 text-md tabular-nums border border-slate-300 dark:border-slate-600 rounded" />
              </Field>
              <Field label={t('rules.simulator.itemCount')}>
                <input type="number" min="1" value={itemCount} onChange={(e) => setItemCount(e.target.value)} className="px-3 h-9 text-md tabular-nums border border-slate-300 dark:border-slate-600 rounded" />
              </Field>
              <Field label={t('rules.field.prime')}>
                <Listbox value={isPrime} onChange={(v) => setIsPrime(v as any)} ariaLabel={t('rules.field.prime')}
                  options={[
                    { value: 'any', label: t('rules.field.primeAny') },
                    { value: 'yes', label: t('rules.field.primeYes') },
                    { value: 'no', label: t('rules.field.primeNo') },
                  ]} />
              </Field>
            </div>
          </Section>

          <button onClick={run} disabled={running} className="h-9 px-4 text-md bg-blue-600 dark:bg-blue-700 text-white rounded hover:bg-blue-700 dark:hover:bg-blue-600 disabled:opacity-50 inline-flex items-center gap-1.5">
            <FlaskConical size={14} /> {running ? t('common.loading') : t('rules.simulator.runButton')}
          </button>

          {result && (
            <Section title={t('rules.simulator.result')}>
              {result.matchedRule ? (
                <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded p-3 space-y-2">
                  <div className="flex items-center gap-2 text-md font-semibold text-emerald-900">
                    <Check size={14} /> {t('rules.simulator.matched', { name: result.matchedRule.ruleName, priority: result.matchedRule.priority })}
                  </div>
                  <pre className="text-xs bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900 rounded p-2 overflow-x-auto">
                    {JSON.stringify(result.matchedRule.actions, null, 2)}
                  </pre>
                </div>
              ) : (
                <div className="bg-slate-50 dark:bg-slate-800 border border-default dark:border-slate-700 rounded p-3 text-md text-slate-700 dark:text-slate-300">
                  {t('rules.simulator.noMatch', { n: result.rulesEvaluated })}
                </div>
              )}
              {result.trace.length > 0 && (
                <details className="group mt-2">
                  <summary className="cursor-pointer text-sm font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider hover:text-slate-700 dark:hover:text-slate-300">
                    {t('rules.simulator.trace', { n: result.trace.length })}
                  </summary>
                  <div className="mt-2 space-y-1">
                    {result.trace.map((row) => (
                      <div key={row.ruleId} className="flex items-center gap-2 text-sm">
                        <span className="text-slate-500 dark:text-slate-400 w-8 text-right tabular-nums">{row.priority}</span>
                        <span className={row.matched ? 'text-emerald-700 dark:text-emerald-300 font-medium' : 'text-slate-500 dark:text-slate-400'}>
                          {row.matched ? '✓' : '·'}
                        </span>
                        <span className="flex-1 text-slate-700 dark:text-slate-300">{row.ruleName}</span>
                        {row.matched && (
                          <ArrowRight size={11} className="text-emerald-600 dark:text-emerald-400" />
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </Section>
          )}
        </div>
      </div>
    </div>
  )
}
