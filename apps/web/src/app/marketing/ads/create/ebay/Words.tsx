'use client'

/** The ad groups of "my keywords": each with its start bid, its words and what it never shows for. */
import { useState } from 'react'
import { Info, Plus } from 'lucide-react'
import { Disclosure, Field, Listbox, Tabs } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { Card, MoneyField } from '../_makers/parts'
import { BlocksPanel, WordsPanel } from '../_makers/WordsPanel'
import type { Idea } from '../_makers/words'
import { emptyGroup, LEAST_WORD, wordWhy, type EbayForm, type Group } from './ebay'
import { ideaWords, type SetEbay } from './useEbay'

export function Words({ step, f, set, currency, place, ideas, reading, none }: { step: number; f: EbayForm; set: SetEbay; currency: string; place: string; ideas: readonly Idea[]; reading: boolean; none: string }) {
  const [at, setAt] = useState(f.groups[0]?.id ?? 'g1'), g = f.groups.find((x) => x.id === at) ?? f.groups[0]!, put = (p: Partial<Group>) => set((x) => ({ groups: x.groups.map((y) => (y.id === g.id ? { ...y, ...p } : y)) }))
  const add = () => { const id = `g${Math.max(0, ...f.groups.map((x) => Number(x.id.slice(1)) || 0)) + 1}`; set((x) => ({ groups: [...x.groups, emptyGroup(id, `Group ${x.groups.length + 1}`)] })); setAt(id) }
  return (
    <Card step={step} done={f.groups.every((x) => x.words.length > 0)} title="Ad groups and words" sub="Up to 500 groups with 1,000 words each. eBay has no broad blocked words." right={<Button size="sm" onClick={add}><Plus size={13} aria-hidden /> Ad group</Button>}>
      {f.groups.length > 1 && <Tabs ariaLabel="Ad groups" overflow="scroll" tabs={f.groups.map((x) => ({ id: x.id, label: x.name || 'No name', count: x.words.length }))} active={g.id} onChange={setAt} />}
      <div className="ads-three"><Field label="Ad group" required error={g.name.trim() ? undefined : 'Give it a name'}><Input value={g.name} onChange={(e) => put({ name: e.target.value })} /></Field><MoneyField size="md" label="Start bid" aria="Start bid" required currency={currency} value={g.bid} onChange={(bid) => put({ bid })} error={wordWhy(g.bid, currency)} hint="For words without a bid of their own" />
        {f.groups.length > 1 && <Field label="Your listings go into"><Listbox width="100%" ariaLabel="Your listings go into" value={f.groups.some((x) => x.id === f.into) ? f.into : f.groups[0]!.id} onChange={(into) => set({ into })} options={f.groups.map((x) => ({ value: x.id, label: x.name || 'No name' }))} /></Field>}</div>
      <p className="ads-check"><Info size={14} aria-hidden /><span>{ideaWords(f.market, place)}</span></p>
      <WordsPanel key={g.id} value={g.words} onChange={(words) => put({ words })} ideas={ideas} reading={reading} kinds={['PHRASE', 'EXACT', 'BROAD']} bid={g.bid} least={LEAST_WORD} first={none} currency={currency} />
      <Disclosure summary={`Blocked words (${g.blocks.length})`}><BlocksPanel key={g.id} value={g.blocks} onChange={(blocks) => put({ blocks })} /></Disclosure>
      {f.groups.length > 1 && <span><Button size="sm" onClick={() => { set((x) => ({ groups: x.groups.filter((y) => y.id !== g.id) })); setAt(f.groups.find((y) => y.id !== g.id)!.id) }}>Take “{g.name || 'this group'}” away</Button></span>}
    </Card>
  )
}
