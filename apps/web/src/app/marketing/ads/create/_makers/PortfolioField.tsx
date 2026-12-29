'use client'

/** The portfolio the new campaigns join: one that Amazon has in this market, none, or a new one made here. */
import { useEffect, useState } from 'react'
import { Banner, Field, Listbox } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { assignablePortfolios, isLocalOnlyPortfolio, type PortfolioOption } from '../../_shared/portfolioPicker'
import { Planned } from './parts'
import { Swap } from '../../_parts/Swap'
import { TypedModal } from '../../_parts/TypedKept'

export function PortfolioField({ market, value, onChange, idea }: { market: string; value: string; onChange: (id: string) => void; /** The name a new one begins with. */ idea: string }) {
  const [list, setList] = useState<{ of: string; items: PortfolioOption[] | null }>({ of: '', items: null }), [failed, setFailed] = useState(false)
  const [ask, setAsk] = useState(false), [name, setName] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null)
  useEffect(() => {
    if (!market) return
    let alive = true
    setFailed(false)
    fetch(`${getBackendUrl()}/api/advertising/portfolios?marketplace=${encodeURIComponent(market)}`).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return (await r.json()) as { portfolios?: PortfolioOption[] } })
      .then((j) => { if (alive) setList({ of: market, items: assignablePortfolios(j.portfolios ?? [], market) }) }).catch(() => { if (alive) { setFailed(true); setList({ of: market, items: null }) } })
    return () => { alive = false }
  }, [market])
  const items = list.of === market ? list.items : null
  // One of another market, or one that only Nexus knows, would make Amazon refuse the campaign.
  useEffect(() => { if (value && items && !items.some((p) => p.portfolioId === value)) onChange('') }, [value, items, onChange])
  const make = async () => {
    setBusy(true); setBad(null)
    try {
      const r = await fetch(`${getBackendUrl()}/api/advertising/portfolios`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), marketplace: market }) })
      const j = (await r.json().catch(() => null)) as { portfolio?: { portfolioId: string; name: string }; error?: string } | null
      if (!r.ok || !j?.portfolio) throw new Error(j?.error || 'The portfolio was not made')
      const p = j.portfolio
      if (isLocalOnlyPortfolio(p.portfolioId)) throw new Error('It is only in Nexus: Nexus may not write in this market now, so Amazon does not know it and no campaign can join it')
      setList((l) => ({ of: market, items: [...(l.items ?? []).filter((x) => x.portfolioId !== p.portfolioId), { portfolioId: p.portfolioId, name: p.name, marketplace: market }] }))
      onChange(p.portfolioId); setAsk(false)
    } catch (e) { setBad((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Field label="Portfolio" hint={failed ? undefined : 'A folder with one cap for all'} error={failed ? 'Your portfolios could not be read' : undefined}>
      <Listbox width="100%" searchable ariaLabel="Portfolio" disabled={!market} value={value} onChange={onChange} options={[{ value: '', label: market && !items && !failed ? 'Reading…' : 'No portfolio' }, ...(items ?? []).map((p) => ({ value: p.portfolioId, label: p.name }))]} actions={[{ id: 'new', label: 'New portfolio…', onSelect: () => { setName(idea.trim()); setBad(null); setAsk(true) } }]} />
      {ask && <TypedModal open onClose={() => setAsk(false)} size="sm" busy={busy} title="New portfolio" subtitle="It is made at Amazon now, empty. Your new campaigns join it." footer={<><Button onClick={() => setAsk(false)}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : name.trim() ? null : 'Give it a name'} onClick={() => void make()}><Swap now={busy ? 'Making it…' : 'Make it'} all={['Making it…', 'Make it']} /></Button></>}><div className="ads-col ads-gap"><Field label="Name"><Input value={name} maxLength={128} onChange={(e) => setName(e.target.value)} data-autofocus /></Field>{bad && <Banner tone="danger" title="It was not made">{bad}</Banner>}</div></TypedModal>}
    </Field>
  )
}
/** Where a maker cannot put its campaign into one yet. */
export const NoPortfolio = () => <Field label={<span className="mk-lv">Portfolio <Planned /></span>} hint="Put it into a folder after the start"><Listbox width="100%" disabled ariaLabel="Portfolio" value="" onChange={() => undefined} options={[{ value: '', label: 'No portfolio' }]} /></Field>
