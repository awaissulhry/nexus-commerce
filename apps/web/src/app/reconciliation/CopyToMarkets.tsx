'use client'

/** Copy to markets: the facts of one market that was pulled, into other markets, with the texts and fixed values translated. In Nexus only. */
import { useState } from 'react'
import { Copy } from 'lucide-react'
import { Banner, Card, Field } from '@/design-system/components'
import { Button, Checkbox, FilterChip } from '@/design-system/primitives'
import { Choice, GoOn, JobLines, MarketPick, ProductType, useJob, useProductTypes } from './jobParts'
import { MARKETS, copyHeld, copyLines, marketName, type CopyJob } from './reconModel'
import { reasonWords } from './reconWords'
import s from './reconciliation.module.css'
import { SteadyWords } from '../_shared/steady-words/SteadyWords'

export function CopyToMarkets({ held }: { held: string | null }) {
  const types = useProductTypes(), [source, setSource] = useState('IT'), [chosen, setChosen] = useState<string[]>(['DE', 'FR', 'ES', 'UK']), [type, setType] = useState('')
  const [texts, setTexts] = useState(true), [values, setValues] = useState(true)
  const { job, busy, problem, start } = useJob<CopyJob>((id) => `/reconciliation/propagate/status/${id}`)
  // The market it comes from is never one it goes to, also when it was ticked before.
  const others = MARKETS.filter((market) => market !== source), targets = others.filter((market) => chosen.includes(market))
  const go = () => void start('/reconciliation/propagate/start', { sourceMarket: source, targetMarkets: targets, productType: type.trim().toUpperCase(), translateText: texts, translateEnums: values }, (jobId) => ({ jobId, sourceMarket: source, targetMarkets: [...targets], status: 'running', markets: {} }))
  const copyTo = `Copy to ${targets.length === 1 ? marketName(targets[0]) : `${targets.length} markets`}`
  return (
    <Card header="Copy to markets" headingLevel={2} description="Takes what one market has and puts it into others, translated. It stays in Nexus until you publish.">
      <div className={s.fields}>
        <Choice label="From" hint="Pull this market from Amazon first."><MarketPick label="From" value={source} onChange={setSource} /></Choice>
        <Choice label="To"><span className={s.ticks} role="group" aria-label="To">{others.map((market) => <FilterChip key={market} size="md" checked={chosen.includes(market)} onClick={() => setChosen((was) => (was.includes(market) ? was.filter((m) => m !== market) : [...was, market]))}>{marketName(market)}</FilterChip>)}</span></Choice>
        <Field label="Product type"><ProductType value={type} onChange={setType} types={types} /></Field>
        <div className={s.checks}><Checkbox checked={texts} onChange={(e) => setTexts(e.target.checked)} label="Translate the texts (AI)" /><Checkbox checked={values} onChange={(e) => setValues(e.target.checked)} label="Translate the fixed values, for example colours (AI)" /></div>
      </div>
      <div className={s.go}><Button variant="primary" heldReason={held ?? (busy ? 'It is running now.' : copyHeld(type, targets))} onClick={go}><Copy size={14} aria-hidden /> <SteadyWords now={busy ? 'Copying…' : copyTo} all={[copyTo, 'Copying…']} /></Button>
        <span className={s.note}>One question to the AI for each market.</span></div>
      {problem && <Banner tone="danger" title="It did not start">{problem}</Banner>}
      {job?.fatalError && <Banner tone="danger" title="It stopped">{reasonWords(job.fatalError)}</Banner>}
      {job && <JobLines lines={copyLines(job)} />}
      {job?.status === 'done' && <GoOn />}
    </Card>
  )
}
