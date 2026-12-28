'use client'

/**
 * The planned publishes over the publish history: what waits for its hour, what was not sent and why, and what went out in the last week.
 * On the page of the business one quiet line says that nothing is planned; on a product nothing is shown then.
 */
import { useMemo, useState } from 'react'
import { Button, Pill } from '@/design-system/primitives'
import { Banner } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { countWords, inOrder, PLANS_OFF, sentenceOf, stateOf, zoneWords, type PlannedPublish } from './plannedModel'
import { PlanWindow } from './PlanWindow'
import { usePlans } from './usePlans'
import styles from './planned.module.css'

export function PlannedList({ productId }: { productId?: string }) {
  const { state, answer, error, reload } = usePlans(productId)
  const [openId, setOpenId] = useState<string | null>(null)
  // The plan as it was when its window opened: a take-back takes it out of the list, and its window still says what was done.
  const [opened, setOpened] = useState<PlannedPublish | null>(null)
  const rows = useMemo(() => inOrder(answer?.plans ?? []), [answer])
  const show = (plan: PlannedPublish) => { setOpened(plan); setOpenId(plan.id) }
  const columns = useMemo((): Column<PlannedPublish>[] => [
    // The state stands under the hour: a phone shows it without a scroll to the side.
    { key: 'when', label: 'When', width: 170, render: plan => { const now = stateOf(plan); return <span className={styles.cell}><strong>{plan.when}</strong><Pill tone={now.tone} dot>{now.label}</Pill></span> } },
    ...(productId ? [] : [{ key: 'product', label: 'Product', width: 260, render: (plan: PlannedPublish) => <span className={styles.cell}><span className={styles.sku}>{plan.sku}</span>{plan.name && <span className={styles.muted}>{plan.name}</span>}</span> }]),
    { key: 'says', label: 'What happens', width: 380, render: plan => <span className={styles.cell}>{plan.why[0] ?? sentenceOf(plan)}{plan.why.length > 1 ? ` And ${plan.why.length - 1} more.` : ''}</span> },
    { key: 'where', label: 'Where', width: 170, render: plan => <span className={styles.cell}>{plan.places.join(', ')}</span> },
    { key: 'person', label: 'By', width: 130, render: plan => <span className={styles.cell}>{plan.person ?? '—'}</span> },
    { key: 'open', label: <span className="nds-vh">Open</span>, width: 90, render: plan => <Button size="sm" aria-label={`Open the plan of ${plan.sku} for ${plan.when}`} onClick={event => { event.stopPropagation(); show(plan) }}>Open</Button> },
  ], [productId])

  if (state === 'loading') return productId ? null : <p className={styles.muted}>Looking for planned publishes…</p>
  if (state === 'failed') return <Banner tone="danger" title="The planned publishes could not be read" action={<Button size="sm" onClick={() => void reload()}>Try again</Button>}>{error}</Banner>
  const window = opened && openId && <PlanWindow key={openId} plan={opened} answer={answer!} onChanged={() => void reload()} onClose={() => setOpenId(null)} />
  if (!rows.length) return <>{!productId && <p className={styles.muted}>{answer!.on ? 'Nothing is planned. To plan a publish, choose “On a day” in the publish window.' : `Nothing is planned. ${PLANS_OFF}`}</p>}{window}</>
  return <section className={styles.plans} aria-label="Planned publishes">
    <div className={styles.head}><h2>Planned for a day</h2><span className={styles.muted}>{countWords(answer!.plans, answer!.more)} · {zoneWords(answer!.timeZone)}</span></div>
    {!answer!.on && <Banner tone="warning" title={PLANS_OFF}>A plan whose hour comes is not sent. You are asked about it then.</Banner>}
    {error && <Banner tone="warning" title="These plans may be old" action={<Button size="sm" onClick={() => void reload()}>Read again</Button>}>{error}</Banner>}
    <DataGrid<PlannedPublish> ariaLabel="Planned publishes" size="sm" headerMenus={false} columns={columns} rows={rows} rowKey={plan => plan.id}
      rowClassName={() => styles.row} rowProps={plan => ({ onClick: () => show(plan) })} />
    {answer!.more > 0 && <p className={styles.muted}>{answer!.more.toLocaleString('en')} later plans are not in this list.</p>}
    {window}
  </section>
}
