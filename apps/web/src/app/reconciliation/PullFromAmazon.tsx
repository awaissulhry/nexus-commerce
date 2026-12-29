'use client'

/** Pull from Amazon: what Amazon holds for each SKU of a product type, from one market or from all of them. */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { Banner, Card, Field } from '@/design-system/components'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { Choice, GoOn, JobLines, MarketPick, ProductType, useJob, useProductTypes } from './jobParts'
import { MARKETS, pullHeld, pullLine, type PullAllJob, type PullJob } from './reconModel'
import { reasonWords } from './reconWords'
import s from './reconciliation.module.css'
import { SteadyWords } from '../_shared/steady-words/SteadyWords'

const BASE = '/reconciliation/flat-file-pull'
export function PullFromAmazon({ held }: { held: string | null }) {
  const types = useProductTypes(), [every, setEvery] = useState(true), [market, setMarket] = useState('IT'), [type, setType] = useState('')
  const one = useJob<PullJob>((id) => `${BASE}/status/${id}`), all = useJob<PullAllJob>((id) => `${BASE}/status-all/${id}`)
  const busy = one.busy || all.busy, problem = one.problem ?? all.problem
  const start = () => {
    const productType = type.trim().toUpperCase()
    if (every) { one.clear(); void all.start(`${BASE}/start-all`, { productType, markets: MARKETS }, (jobId) => ({ jobId, markets: [...MARKETS], currentMarket: null, status: 'running', perMarket: {} })) }
    else { all.clear(); void one.start(`${BASE}/start`, { marketplace: market, productType }, (jobId) => ({ jobId, marketplace: market, status: 'running', progress: 0, total: 0, pulled: 0, skipped: 0, failed: 0 })) }
  }
  const lines = all.job ? MARKETS.map((m) => pullLine(m, all.job!.perMarket[m] ?? null, all.job!.currentMarket)) : one.job ? [pullLine(one.job.marketplace, one.job)] : []
  const done = all.job?.status === 'done' || (one.job?.status === 'done' && one.job.pulled > 0)
  return (
    <Card header="Pull from Amazon" headingLevel={2} description="Reads what Amazon holds for each SKU. Nothing is sent to Amazon.">
      <div className={s.fields}>
        <Choice label="From"><SegmentedControl ariaLabel="From" options={[{ value: 'all', label: 'All five markets' }, { value: 'one', label: 'One market' }]} value={every ? 'all' : 'one'} onChange={(next) => setEvery(next === 'all')} /></Choice>
        {!every && <Choice label="Market"><MarketPick label="Market" value={market} onChange={setMarket} /></Choice>}
        <Field label="Product type"><ProductType value={type} onChange={setType} types={types} /></Field>
      </div>
      <div className={s.go}><Button variant="primary" heldReason={held ?? (busy ? 'It is running now.' : pullHeld(type))} onClick={start}><Download size={14} aria-hidden /> <SteadyWords now={busy ? 'Pulling…' : 'Pull from Amazon'} all={['Pull from Amazon', 'Pulling…']} /></Button>
        <span className={s.note}>About 2 to 5 minutes for a market with 280 SKUs. Amazon allows only so many questions a minute.</span></div>
      {problem && <Banner tone="danger" title="It did not start">{problem}</Banner>}
      {all.job?.fatalError && <Banner tone="danger" title="It stopped">{reasonWords(all.job.fatalError)}</Banner>}
      {lines.length > 0 && <JobLines lines={lines} />}
      {done && <GoOn />}
    </Card>
  )
}
