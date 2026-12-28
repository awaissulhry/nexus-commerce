'use client'

/**
 * Outbound › Shipping rules › Test the rules with an order (`?test=1`; board O30cRuleTest), a centred modal.
 *
 *   Order (the ship queue, due first) · Run the test
 *   Result   "“Rule” wins" with its actions (label extras that are not switched on tagged "Saved, not in use"), or "No rule matches"
 *            Every rule, top to bottom (Wins · Would match, but a rule above won · No match)
 *            What the test used (the order's facts as the applier reads them, weight and hazmat included)
 *   Foot     Done
 *
 * The test is POST /api/fulfillment/shipping-rules/simulate { orderId }: the same check as at shipment create, nothing
 * saved, no counter bumped. Changing the order clears the result and drops a test still on its way: only the answer
 * of the latest run, for the order shown, is ever drawn.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { Banner, Field, KeyValue, Modal } from '@/design-system/components'
import { Button, Select, Skeleton, Tag } from '@/design-system/primitives'
import { readTestOrders, simulateRules } from './rulesApi'
import {
  LABEL_EXTRAS_ONLY, TEST_NOT_RAN, TEST_ORDERS_SHOWN, orderOptionWords, ordersHint, ordersProblem, testProblem, testResult,
  type TestOrder, type TestResult,
} from './ruleForm'
import { LATER_TAG, type RuleTag } from './rulesModel'
import s from './rules.module.css'

type Orders = { items: TestOrder[]; total: number } | { error: string } | null

export function RuleTest({ tags, onClose }: { tags: readonly RuleTag[]; onClose: () => void }) {
  const [orders, setOrders] = useState<Orders>(null)
  const [orderId, setOrderId] = useState('')
  const [result, setResult] = useState<TestResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [running, setRunning] = useState(false)

  const loadOrders = useCallback(async (signal?: AbortSignal) => {
    setOrders(null)
    try {
      const a = await readTestOrders(TEST_ORDERS_SHOWN, signal)
      if (a.ok && a.body) {
        const items = a.body.items ?? []
        setOrders({ items, total: a.body.total ?? items.length })
        setOrderId((id) => (items.some((o) => o.id === id) ? id : items[0]?.id ?? ''))
      } else setOrders({ error: ordersProblem(a.status, a.body) })
    } catch {
      // Aborted: the window closed.
    }
  }, [])
  useEffect(() => {
    const c = new AbortController()
    void loadOrders(c.signal)
    return () => c.abort()
  }, [loadOrders])

  // Each run has a number; an answer that is not the latest run's is dropped (and its request aborted).
  const seq = useRef(0)
  const inflight = useRef<AbortController | null>(null)
  const drop = useCallback(() => {
    seq.current += 1
    inflight.current?.abort()
    inflight.current = null
    setRunning(false)
  }, [])
  useEffect(() => drop, [drop])
  const run = useCallback(async () => {
    if (!orderId) return
    drop()
    const mine = seq.current
    const controller = new AbortController()
    inflight.current = controller
    setRunning(true)
    setResult(null)
    setProblem(null)
    try {
      const a = await simulateRules(orderId, controller.signal)
      if (mine !== seq.current) return
      if (a.ok && a.body) setResult(testResult(a.body, tags))
      else setProblem(testProblem(a.status, a.body))
    } catch {
      // Aborted: the order changed, a newer run started or the window closed.
    } finally {
      if (mine === seq.current) { setRunning(false); inflight.current = null }
    }
  }, [orderId, drop, tags])

  const list = orders && 'items' in orders ? orders.items : null
  const runHeld = running ? 'Testing…' : !list ? 'The orders are not read yet.' : list.length === 0 ? 'There is no order to test with.' : null
  return (
    <Modal
      open
      size="lg"
      sheet
      onClose={onClose}
      title="Test the rules with an order"
      subtitle="The same check that runs when a shipment is created"
      busy={running}
      footer={<Button variant="primary" onClick={onClose}>Done</Button>}
    >
      <div className={s.form} data-rule-test="">
        {orders && 'error' in orders && (
          <Banner tone="danger" title="The orders could not be read" action={<Button size="sm" onClick={() => void loadOrders()}>Try again</Button>}>
            {orders.error}
          </Banner>
        )}
        <div className={s.pick}>
          <Field label="Order" hint={list ? ordersHint(list.length, orders && 'total' in orders ? orders.total : list.length) : 'Orders we ship ourselves'}>
            {list === null && !(orders && 'error' in orders)
              ? <Skeleton height={34} />
              : (
                <Select id="sr-test-order" value={orderId} onChange={(e) => { drop(); setOrderId(e.target.value); setResult(null); setProblem(null) }}>
                  {(list ?? []).map((o) => <option key={o.id} value={o.id}>{orderOptionWords(o)}</option>)}
                  {list?.length === 0 && <option value="">No order waits to be shipped</option>}
                </Select>
              )}
          </Field>
          <div>
            <Button onClick={() => void run()} heldReason={runHeld}><Play size={13} aria-hidden /> Run the test</Button>
          </div>
        </div>

        {problem && <Banner tone="danger" title="The test did not run">{problem}</Banner>}
        {!result && !problem && <p className={s.p}>{TEST_NOT_RAN}</p>}
        {result && (
          <>
            {result.winner ? (
              <Banner tone="success" title={`“${result.winner.name}” wins`}>
                <span className={s.chips}>
                  {result.winner.chips.map((c, i) => <Tag key={i} tone={c.tone}>{c.w}</Tag>)}
                  {result.winner.hasLater && <Tag tone="warning">{LATER_TAG}</Tag>}
                </span>
                {result.winner.noNow && <span className={s.line}>{LABEL_EXTRAS_ONLY}</span>}
              </Banner>
            ) : (
              <Banner tone="neutral" title="No rule matches">The shipment gets the default carrier and service.</Banner>
            )}
            <section className={s.sec} aria-labelledby="sr-trace-h">
              <h4 className={s.secH} id="sr-trace-h">Every rule, top to bottom</h4>
              <p className={s.p}>{result.evaluated}</p>
              <ul className={s.trace}>
                {result.trace.map((t) => (
                  <li key={t.id}><Tag tone={t.tone}>{t.word}</Tag><span>{t.name}</span></li>
                ))}
              </ul>
            </section>
            <section className={s.sec} aria-labelledby="sr-used-h">
              <h4 className={s.secH} id="sr-used-h">What the test used</h4>
              <KeyValue columns={3} items={result.used.map((u) => ({ label: u.label, value: u.value }))} />
            </section>
          </>
        )}
      </div>
    </Modal>
  )
}
