'use client'

/** "Then" of a harvest or a negative rule, and "Only some searches". The ticks here are for all ad groups at once; step 1 sets one. */
import { X } from 'lucide-react'
import { Disclosure, Field } from '@/design-system/components'
import { Button, Checkbox, Select, Toggle } from '@/design-system/primitives'
import { Line, targetsOf } from './bits'
import { withTerms, type MatchKey, type NegationLevel, type RuleDraft } from './draft'
import { exactHeld } from './groups'
import { plural } from './kinds'
import { WordsBox } from '../../_parts/WordsBox'

type Set = (patch: Partial<RuleDraft>) => void
const all = (d: RuleDraft, k: MatchKey) => { const t = targetsOf(d); return t.length > 0 && t.every((g) => g.types[k]) }
const some = (d: RuleDraft, k: MatchKey) => targetsOf(d).some((g) => g.types[k])
/** One tick for every ad group the rule makes (or blocks) in. */
export function tickAll(d: RuleDraft, k: MatchKey, v: boolean): RuleDraft['paths'] {
  const ids = new Set(targetsOf(d))
  return d.paths.map((p) => ({ ...p, groups: p.groups.map((g) => (ids.has(g) ? { ...g, types: { ...g.types, [k]: v } } : g)) }))
}

export function Then({ d, set, readOnly }: { d: RuleDraft; set: Set; readOnly?: boolean }) {
  const neg = d.kind === 'negative-targeting', pause = neg && d.waste.on && d.waste.kind === 'PAUSE_KEYWORD', exact = exactHeld(d), none = !targetsOf(d).length
  const tick = (k: MatchKey, w: string, off?: boolean) => {
    const on = all(d, k), part = some(d, k) && !on
    return <Checkbox ref={(el) => { if (el) el.indeterminate = part }} checked={on} disabled={readOnly || off || none} onChange={(e) => set({ paths: tickAll(d, k, e.target.checked) })} label={w} />
  }
  const mixed = (['E', 'P', 'product'] as const).some((k) => some(d, k) && !all(d, k))
  const switchRow = (on: boolean, label: string, words: string, put: (v: boolean) => void) => <div className="ads-row ads-nowrap"><Toggle checked={on} onChange={put} disabled={readOnly} aria-label={label} /><span>{words}</span></div>
  if (!neg) return (
    <div className="ads-col">
      <div className="cond"><span>make it a keyword:</span>{tick('E', 'Exact')}{tick('P', 'Phrase')}</div>
      {none && <Line>Add ad groups in step 1 first. Then you set here what Nexus makes in them.</Line>}
      {mixed && <Line>Not the same in every path. A tick here sets them all; step 1 sets one.</Line>}
      {switchRow(d.negateInSource, 'Block it where it was found', 'Block it where it was found, so you do not pay twice', (negateInSource) => set({ negateInSource }))}
      {d.negateInSource && <Line>Only after the new keyword is really at Amazon.</Line>}
      {switchRow(d.dedupe, 'Never make a keyword twice', 'Never make a keyword that is already there', (dedupe) => set({ dedupe }))}
    </div>
  )
  return (
    <div className="ads-col">
      {pause && <><div className="cond"><b>pause our keyword, and keep it paused</b></div><Line>From step 4. A pause does not use the grey parts: how to block, where to block, words, and words that sold.</Line></>}
      <div className={pause ? 'ads-col ads-r-off' : 'ads-col'} inert={pause || undefined}>
        <div className="cond">
          <span>block it as</span>{tick('E', 'Exact')}{tick('P', 'Phrase', exact)}{tick('product', 'Product', exact)}<span>in</span>
          <Select size="sm" aria-label="Where to block" value={d.negationLevel} disabled={readOnly} onChange={(e) => set({ negationLevel: e.target.value as NegationLevel })}><option value="adgroup">the ad group</option><option value="campaign">the campaign</option><option value="both">both</option></Select>
        </div>
        {none && !pause && <Line>Add ad groups in step 1 first. Then you set here how Nexus blocks in them.</Line>}
        {exact && !pause && <Line>“Stop waste alone” is on, so only exact words are blocked.</Line>}
        {mixed && <Line>Not the same in every ad group. A tick here sets them all; step 1 sets one.</Line>}
        {d.negationLevel !== 'adgroup' && <Line tone="warn">Amazon has never confirmed one of our blocks for a whole campaign. A block in the ad group works.</Line>}
        {switchRow(d.dedupe, 'Never block twice', 'Do not block what is already blocked', (dedupe) => set({ dedupe }))}
        {switchRow(d.protectConverting, 'Keep words that sell', `Never block a word that sold in the last ${d.numbers.protect.trim() || '30'} days`, (protectConverting) => set({ protectConverting }))}
      </div>
    </div>
  )
}

const wordsOf = (d: RuleDraft, op: 'contains' | 'not') => d.terms.filter((t) => t.op === op).map((t) => t.term)
/** The search box takes a list, too: "kids, women" or one word on each line. */
const split = (words: string[]) => [...new Set(words.flatMap((w) => w.split(/[\n,]/)).map((w) => w.trim()).filter(Boolean))]
export function TermFilters({ d, set, protectedWords, readOnly }: { d: RuleDraft; set: Set; /** null: not read. */ protectedWords: number | null; readOnly?: boolean }) {
  const neg = d.kind === 'negative-targeting', off = neg && d.waste.on && d.waste.kind === 'PAUSE_KEYWORD', yes = wordsOf(d, 'contains'), no = wordsOf(d, 'not'), n = yes.length + no.length
  const parts = [n > 0 && plural(n, 'word'), d.brand.length > 0 && 'leaves out my brand', d.competitorOnly && 'only products of others', neg && protectedWords ? `leaves out ${plural(protectedWords, 'protected word')}` : null].filter(Boolean)
  return (
    <Disclosure summary={<>Only some searches <span className="ads-muted">· {off ? 'not used by a pause' : parts.length ? parts.join(', ') : 'all of them now'}</span></>}>
      <div className={off ? 'ads-col ads-r-off' : 'ads-col'} inert={off || undefined}>
        <div className="ads-two">
          <Field label="Must contain" hint="One of these words"><WordsBox aria-label="Must contain" value={yes} disabled={readOnly} onChange={(v) => set({ terms: withTerms(d.terms, 'contains', split(v)) })} placeholder="Type a word, Enter" /></Field>
          <Field label="Must not contain"><WordsBox aria-label="Must not contain" value={no} disabled={readOnly} onChange={(v) => set({ terms: withTerms(d.terms, 'not', split(v)) })} placeholder="Type a word, Enter" /></Field>
          <Field label="My brand words" hint="Never touched"><WordsBox aria-label="My brand words" value={d.brand} disabled={readOnly} onChange={(v) => set({ brand: split(v) })} placeholder="Type a word, Enter" /></Field>
          <Checkbox checked={d.competitorOnly} disabled={readOnly} onChange={(e) => set({ competitorOnly: e.target.checked })} label="Only products of others (ASIN)" />
        </div>
        {n > 0 && !readOnly && <div><Button size="xs" variant="quiet" onClick={() => set({ terms: [] })}><X size={12} aria-hidden /> Remove all {plural(n, 'word')}</Button></div>}
      </div>
    </Disclosure>
  )
}
