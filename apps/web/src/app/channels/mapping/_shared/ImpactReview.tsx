'use client'

import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { useEffect, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { productWorkspaceHref } from '@/app/_shared/product-workspace-href'
import { Banner, KeyValue, Pagination, ProgressBar } from '@/design-system/components'
import type { ColDef } from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { DataGrid } from '@/design-system/grid/datagrid'
import { when } from '@/design-system/grid/renderers/format'
import { Button } from '@/design-system/primitives'
import { num, plainValue } from '@/design-system/lib/format'
import { channelLabel } from '../files/model'
import * as api from './api'
import styles from './impactReview.module.css'

// A value in plain words, whole — never raw JSON (grid audit wave 3, D10).
const value = (v: unknown) => v == null ? 'Empty' : plainValue(v)
const SCOPE_WORD = { familyId: 'family', sharedCategoryId: 'your category', marketplaceCategoryId: 'category of the channel' } as const
const scopeWords = (scope: api.PresentationRule['scope']) => {
  const only = (Object.keys(SCOPE_WORD) as (keyof typeof SCOPE_WORD)[]).filter(key => scope[key]).map(key => `${SCOPE_WORD[key]} ${scope[key]}`)
  return only.length ? `Only for: ${only.join(', ')}. ` : ''
}
/** The two rows that are no field of the channel. */
const FIELD_WORD: Record<string, string> = { __category: 'Category', __variationOrder: 'Order of colours and sizes' }

type Row = api.MappingImpact['rows'][number]
const rowKey = (r: Row) => JSON.stringify([r.productId, r.listingId, r.field])
const place = (r: Row, market: string) => `${r.listingId ? 'Has a listing' : 'No listing yet'} · ${r.market ?? market}${r.language ? ` · ${r.language}` : ''}`
/** What the rule does to one value. The table and the phone's cards draw the same four. */
const FACTS = [
  { key: 'field', label: 'Field', width: 130, render: (r: Row) => <span className={styles.lines}>{FIELD_WORD[r.field] ?? r.field}</span> },
  { key: 'before', label: 'Before', width: 190, render: (r: Row) => <span className={styles.value}>{value(r.before)}</span> },
  { key: 'after', label: 'After', width: 190, render: (r: Row) => <span className={styles.value}>{value(r.after)}</span> },
  { key: 'result', label: 'Result', width: 210, render: (r: Row) => <span className={styles.lines}>{r.errors.join(' · ') || (r.preserved ? 'Your own value stays' : r.changed ? 'Will change' : 'Stays the same')}</span> },
]
// The title of a card is the value of its column, not what the column draws: without one it was the row's own key.
const CARD_COLUMNS: ColDef<Row>[] = [{ colId: 'product', field: 'sku', headerName: 'Product' }, { colId: 'place', headerName: 'Place' }, ...FACTS.map(f => ({ colId: f.key, headerName: f.label }))]

/** What a rule, a category or a copy would change, before it is switched on. It has an address of its own (`alone`), so one can come back to it. */
export function ImpactReview({ jobId, alone = false, onApplied }: { jobId: string; alone?: boolean; onApplied?: () => void | Promise<void> }) {
  const [impact, setImpact] = useState<api.MappingImpact | null>(null)
  const [page, setPage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [assignmentHref, setAssignmentHref] = useState<string | null>(null)
  const phone = useCardList()
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    setImpact(null)
    const poll = async () => {
      try {
        const result = await api.readImpact(jobId, page, controller.signal)
        if (controller.signal.aborted) return
        setImpact(result); setError(null)
        if (result.state === 'MAPPING_SCANNING') timer = setTimeout(poll, 1500)
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e)) }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [jobId, page])
  const activate = async () => {
    setBusy(true); setError(null)
    try { await api.activateImpact(jobId); setImpact(old => old ? { ...old, state: 'MAPPING_APPLIED' } : old); await onApplied?.() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const hrefOf = (r: Row) => productWorkspaceHref({ productId: r.productId, id: r.listingId ?? undefined, channel: impact?.channel ?? '', marketplace: impact?.market ?? '', channelConnectionId: r.accountId, aliasKey: r.aliasKey }, r.field)
  const rule = impact?.presentationChange?.rule
  const held = !impact ? null : busy ? 'It is being switched on' : impact.state === 'MAPPING_SCANNING' ? 'Nexus still counts' : impact.state !== 'MAPPING_REVIEW' ? 'Make a new check first'
    : rule?.order ? 'Take the order out of the rule first' : impact.counts.introducedInvalid > 0 ? 'Correct the rule first: the channel would refuse some values' : null
  const on = impact?.categoryChange ? 'Switch this category on' : 'Switch this rule on'
  return <div className={styles.review}>
    {error && <Banner tone="danger" title="That did not work">{error}</Banner>}
    {!impact ? !error && <ProgressBar indeterminate ariaLabel="Reading what would change" /> : <>
      <Banner tone="info" title={impact.categoryChange ? 'Where this category works' : 'Where this rule works'}>
        {channelLabel(impact.channel)} · {impact.market} · {impact.categoryChange ? 'your category and the ones that follow it' : impact.category ? `category ${impact.category}` : 'all categories'} · {rule?.scope.accountId ? 'one account' : 'all accounts'}.{' '}
        {rule && `${scopeWords(rule.scope)}Priority ${rule.priority}. `}
        It works for the products of today and for new ones. Shared data stays as it is, and so does what you typed on a listing. Nothing is sent: you publish later.
      </Banner>
      {impact.state === 'MAPPING_SCANNING' && <>
        <ProgressBar value={impact.total ? impact.processed / impact.total * 100 : 0} ariaLabel="Products looked at" />
        <p role="status">{num(impact.processed)} of {num(impact.total)} products looked at. The numbers below still grow.</p>
      </>}
      {impact.state === 'MAPPING_STALE' && <Banner tone="warning" title="Something changed while Nexus looked">A product, a field or a rule is different now. Close this, read the rules again and make a new check.</Banner>}
      {impact.state === 'MAPPING_FAILED' && <Banner tone="danger" title="The check did not work">Nexus tried three times. No rule was changed. Open the rule and make a new check.</Banner>}
      {impact.counts.introducedInvalid > 0 && <Banner tone="danger" title="The channel would refuse some values">Correct the rule and make a new check. You can switch it on after that.</Banner>}
      <KeyValue columns={2} items={[
        { label: 'Products it works for', value: num(impact.counts.matchedProducts) },
        { label: 'Listings it works for', value: num(impact.counts.matchedListings ?? 0) },
        { label: 'Listings that change', value: num(impact.counts.affectedListings) },
        { label: 'Values that change', value: num(impact.counts.changed) },
        { label: 'Your own values, they stay', value: num(impact.counts.preservedOverrides) },
        { label: 'Values the channel refuses', value: num(impact.counts.invalid) },
        { label: 'Empty values, also where empty is allowed', value: num(impact.counts.missing ?? 0) },
        { label: 'Values where two rules disagree', value: num(impact.counts.conflicts ?? 0) },
        { label: 'Products it does not touch', value: num(impact.counts.excluded) },
      ]} />
      {impact.restoreRevision && <Banner tone="info">This brings back version {impact.restoreRevision.version} for this whole market.</Banner>}
      {impact.expression && <p>Formula: {impact.expression.name}. Every field that uses it is in this check.</p>}
      {impact.categoryChange && <p>Your category: {impact.categoryChange.categoryId}. A listing with a category of its own keeps it.</p>}
      {impact.cloneSource && <p>{num(impact.cloneSource.cloned)} fields are copied from {channelLabel(impact.cloneSource.channel)} · {impact.cloneSource.market}. {impact.cloneSource.skippedFields?.length ? `Not copied, because this market does not have them: ${impact.cloneSource.skippedFields.join(', ')}.` : 'This market has all of them.'}</p>}
      <p>When you switch it on, Nexus looks once more. If a product, a field or a rule changed after this check, it asks for a new check. New products follow the rule by themselves.</p>
      <p>Version {impact.version} of the rules. Checked {when(impact.createdAt)}.{impact.pages > 1 ? ' The table shows one part: go through its pages to see all.' : ''}</p>
      {/* Now → New, whole and wrapping, in columns that fit the window (grid audit wave 3, D10): the listing in words, not its
          raw id or the account's. */}
      {phone
        ? <GridCardList<Row> label="What changes, for each product" rows={impact.rows} rowId={rowKey} columns={CARD_COLUMNS} hrefOf={hrefOf} linkAs={Link}
            fields={{ product: { role: 'title', draw: r => r.sku }, place: { role: 'subtitle', draw: r => place(r, impact.market) }, ...Object.fromEntries(FACTS.map(f => [f.key, { draw: f.render }])) }} />
        : <DataGrid ariaLabel="What changes, for each product" size="md" headerMenus={false} rows={impact.rows} rowKey={rowKey} columns={[
            { key: 'product', label: 'Product and place', width: 190, render: r => <span className={styles.lines}><Button asChild inline variant="link"><Link href={hrefOf(r)}>{r.sku}</Link></Button><span>{place(r, impact.market)}</span></span> },
            ...FACTS,
          ]} />}
      {impact.pages > 1 && <Pagination page={page + 1} pageCount={impact.pages} onPage={p => setPage(p - 1)} />}
      {impact.state === 'MAPPING_APPLIED' ? <Banner tone="success" title={impact.categoryChange ? 'The category is switched on' : 'The rule is switched on'}>Nexus uses it from now on. Nothing was sent to the channel: you publish when you want.</Banner>
        : <div><Button variant="primary" heldReason={held} onClick={() => void activate()}><SteadyWords now={busy ? 'Switching it on…' : on} all={['Switching it on…', on]} /></Button></div>}
      {impact.presentationChange?.rule?.themeId && !impact.presentationChange.rule.order && impact.state === 'MAPPING_REVIEW' && <>
        <p>Or give this look only to the listings of today, one time. What you chose yourself stays, and new listings do not get it.</p>
        <Button disabled={busy} onClick={() => {
          setBusy(true); setError(null)
          void api.reviewOneTimeAssignment(jobId).then(result => setAssignmentHref(result.href)).catch(e => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false))
        }}>Look at the listings of today</Button>
        {assignmentHref && <Button asChild variant="link"><Link href={assignmentHref}>Open the list and apply it</Link></Button>}
      </>}
      {impact.presentationChange?.rule?.order && <Banner tone="warning" title="This rule holds an order of colours and sizes">Publishing takes the order from each listing, never from a rule. Set it there: open the product, then Variations. Take the order out of the rule, and you can switch the rest on.</Banner>}
      {!alone && <div><Button asChild inline variant="link"><Link href={`/channels/mapping/impact/${jobId}`}>Open this check on its own page</Link></Button></div>}
    </>}
  </div>
}
