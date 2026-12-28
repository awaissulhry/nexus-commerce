'use client'

/**
 * Rules › Automation › "Test · <rule>": the picked rule against one SKU, with the numbers of now. Read only (GET …/automation/rules/:id/on-sku):
 * no run is saved, no counter moves, nobody is told. Every condition stands beside the SKU's own value, so a person sees why a
 * rule takes a SKU or leaves it alone, before the rule is switched on.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { Banner, Card, Listbox, SummaryTable } from '@/design-system/components'
import { Button, Pill } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { answerError } from '../_plan/planWords'
import { testRows, testVerdict, triggerWords, type AutoRule, type Ceiling, type RuleTestAnswer } from './automationModel'
import { RULES_API } from './rulesShared'
import s from './rules.module.css'

export interface RuleTestProps {
  rule: AutoRule
  /** The SKUs to pick from; null = not read. */
  skus: ReadonlyArray<{ productId: string; sku: string; name: string; needsReorder: boolean }> | null
  narrow: boolean
  /** The level of all rules: what the rule may do at most. */
  ceiling: Ceiling
}

export function RuleTest({ rule, skus, narrow, ceiling }: RuleTestProps) {
  const [productId, setProductId] = useState('')
  const [run, setRun] = useState<{ busy: boolean; answer: RuleTestAnswer | null; error: string | null }>({ busy: false, answer: null, error: null })
  // Another rule, another SKU or a changed rule: the old answer is not its answer.
  const turn = useRef(0)
  useEffect(() => { turn.current += 1; setRun({ busy: false, answer: null, error: null }) }, [rule.id, rule.updatedAt, productId])
  const options = useMemo(() => [...(skus ?? [])]
    .sort((a, b) => Number(b.needsReorder) - Number(a.needsReorder) || a.sku.localeCompare(b.sku))
    .map(r => ({ value: r.productId, label: `${r.sku} · ${r.name}` })), [skus])

  const test = async () => {
    const mine = ++turn.current
    setRun({ busy: true, answer: null, error: null })
    const done = (next: { answer: RuleTestAnswer | null; error: string | null }) => { if (mine === turn.current) setRun({ busy: false, ...next }) }
    try {
      const res = await fetch(`${getBackendUrl()}${RULES_API}/automation/rules/${encodeURIComponent(rule.id)}/on-sku?productId=${encodeURIComponent(productId)}`, { cache: 'no-store' })
      const body = await res.json().catch(() => null)
      if (res.ok && body && Array.isArray((body as RuleTestAnswer).conditions)) done({ answer: body as RuleTestAnswer, error: null })
      else done({ answer: null, error: answerError(body, res.status) })
    } catch {
      done({ answer: null, error: 'Nexus did not answer.' })
    }
  }

  const verdict = run.answer && testVerdict(run.answer, rule, ceiling)
  const rows = run.answer ? testRows(run.answer) : []
  return (
    <Card header={`Test · ${rule.name}`} description="On one SKU, with the numbers of now. A look only: no run is saved, no counter moves.">
      <div className={s.cardBody}>
        <Listbox size={narrow ? 'md' : 'sm'} width="100%" searchable ariaLabel="SKU to test the rule on" placeholder={skus ? 'Pick a SKU' : 'Reading the SKUs…'} disabled={!skus?.length} options={options} value={productId} onChange={setProductId} />
        <span className={s.row}>
          <Button size="sm" variant="primary" touch={narrow} heldReason={run.busy ? 'Testing…' : productId ? null : 'Pick a SKU first'} onClick={() => void test()}><Play size={13} aria-hidden /> Test</Button>
          <span className={s.muted}>Trigger: {triggerWords(rule.trigger)}.</span>
        </span>
        <div aria-live="polite" className={s.cardBody}>
          {run.error && <Banner tone="danger" title="The rule was not tested">{run.error}</Banner>}
          {verdict && <Banner tone={verdict.tone === 'neutral' ? 'info' : verdict.tone} title={verdict.title}>{verdict.text}</Banner>}
          {rows.length > 0 && (
            <SummaryTable
              label={`Conditions of ${rule.name} on ${run.answer!.sku}`}
              columns={['The rule wants', 'This SKU has', 'Fits']}
              widths={[undefined, '32%', '72px']}
              rows={rows.map((r, i) => ({ id: String(i), cells: [r.wants, r.has, <Pill key="ok" tone={r.ok ? 'success' : 'neutral'}>{r.ok ? 'Yes' : 'No'}</Pill>] }))}
            />
          )}
        </div>
      </div>
    </Card>
  )
}
