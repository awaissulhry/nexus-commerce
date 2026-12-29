'use client'

/** A missing fact is a button: it opens a small window right there, with what Nexus would take, and Save. */
import { useState } from 'react'
import { ExternalLink, Images, ImagePlus, PencilLine, Plus, Sparkles } from 'lucide-react'
import { keepOf } from '@nexus/shared/price-keep'
import { DetailPopover } from '@/design-system/components'
import { Button, Input, Select } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { NOT_AN_AMOUNT, typedCents } from '@/lib/typed-money'
import { studio, textsFor } from '../_tabs/places'
import { codeProblem, digits, FACTS, kindWord, type FactId, type UnfinishedPage, type UnfinishedRow } from './model'
import s from '../_tabs/lists.module.css'
import u from './unfinished.module.css'

export interface FactAsk { fact: FactId; value?: string; priceCents?: number; codes?: Record<string, string>; photoIds?: string[] }
/** Answers the reasons per size, or null when it is saved. */
export type SaveFact = (row: UnfinishedRow, ask: FactAsk) => Promise<{ error: string; rows: Record<string, string> } | null>

export function FactButton({ row, fact, page, touch, held, priceHeld, onSave, onAmazon }: { row: UnfinishedRow; fact: FactId; page: UnfinishedPage; touch?: boolean; held: string | null; priceHeld: string | null; onSave: SaveFact; onAmazon: (row: UnfinishedRow) => void }) {
  const f = FACTS.find((x) => x.id === fact)!, many = fact === 'code' && row.noCode.length > 1
  return (
    <DetailPopover
      triggerClassName={touch ? `${s.missBtn} ${s.missTouch}` : s.missBtn} panelClassName={s.panel}
      trigger={touch ? <><Plus size={14} aria-hidden />{f.label}{many ? ` · ${row.noCode.length}` : ''}</> : many ? `Type ${row.noCode.length}` : f.verb}
      triggerLabel={`${f.label} is missing for ${row.name || row.sku}`} label={`${f.label}: ${row.name || row.sku}`}
    >
      {({ close }) => <FactForm row={row} fact={fact} page={page} touch={touch} held={fact === 'price' ? held ?? priceHeld : held} onSave={onSave} onAmazon={() => { close(); onAmazon(row) }} close={close} />}
    </DetailPopover>
  )
}

function FactForm({ row, fact, page, touch, held, onSave, onAmazon, close }: { row: UnfinishedRow; fact: FactId; page: UnfinishedPage; touch?: boolean; held: string | null; onSave: SaveFact; onAmazon: () => void; close: () => void }) {
  const [text, setText] = useState(''), [codes, setCodes] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<{ error: string; rows: Record<string, string> } | null>(null), [other, setOther] = useState(false)
  const size = touch ? 'md' as const : 'sm' as const, name = row.name || row.sku
  const save = async (ask: Omit<FactAsk, 'fact'>) => { setBusy(true); setWrong(null); const no = await onSave(row, { fact, ...ask }); setBusy(false); if (no) setWrong(no); else close() }
  const wait = busy ? 'Saving…' : null
  const money = (cents: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: page.currency }).format(cents / 100)
  const priceCents = fact === 'price' ? typedCents(text) : null
  const keep = priceCents && page.keep && row.costCents !== null ? keepOf(priceCents, { ...page.keep.parts, costCents: row.costCents }) : null
  const typed = Object.entries(codes).filter(([, c]) => digits(c)), bad = typed.find(([, c]) => codeProblem(c))
  const problem = wrong && !Object.keys(wrong.rows).length ? <p className={u.wrong} role="alert">{wrong.error}</p> : null
  const pick = (list: readonly string[], label: string, word: (v: string) => string) => (
    <>
      <Select size={size} touch={touch} aria-label={label} value={text} onChange={(e) => setText(e.target.value)}><option value="">Choose…</option>{list.map((v) => <option key={v} value={v}>{word(v)}</option>)}</Select>
      {fact === 'brand' && <Input size={size} touch={touch} aria-label="A brand that is not in the list" placeholder="Or type another one" value={list.includes(text) ? '' : text} onChange={(e) => setText(e.target.value)} />}
      <span className={s.popBtns}><Button size={size} touch={touch} variant="primary" heldReason={held ?? wait ?? (text.trim() ? null : 'Choose one first.')} onClick={() => void save({ value: text.trim() })}>Save</Button></span>
    </>
  )
  return (
    <div className={s.pop}>
      {fact === 'code' && !row.noCode.length && (
        <>
          <h3>It has no sizes yet</h3>
          <p>A bar code belongs to a size. Make the sizes first, then type their codes here.</p>
          <span className={s.popBtns}><Button asChild size={size} touch={touch} variant="primary"><Link href={`${studio(row.id)}?tab=variants`}><Plus size={13} aria-hidden /> Make the sizes</Link></Button></span>
        </>
      )}
      {fact === 'code' && row.noCode.length > 0 && (
        <form className={u.form} onSubmit={(e) => { e.preventDefault(); if (typed.length && !bad && !busy && !held) void save({ codes: Object.fromEntries(typed) }) }}>
          <h3>{row.noCode.length < row.sizes ? `Bar code for ${row.noCode.length} of ${row.sizes} sizes` : row.sizes === 1 ? 'Bar code' : `Bar code for ${row.sizes} sizes`}</h3>
          <div className={u.codes} style={{ ['--label' as string]: `${Math.min(15, Math.max(4, ...row.noCode.map((z) => z.label.length))) + 1}ch` }}>
            {row.noCode.map((z, i) => { const no = codeProblem(codes[z.id] ?? '') ?? wrong?.rows[z.id] ?? null, done = digits(codes[z.id] ?? '').length >= 8; return (
              <label className={s.popRow} key={z.id}><b title={z.sku}>{z.label}</b><span><Input size={size} touch={touch} autoFocus={i === 0} inputMode="numeric" className={s.mono} aria-label={`Bar code of ${z.label}`} aria-invalid={!!no && done} placeholder="13 numbers" value={codes[z.id] ?? ''} onChange={(e) => { setCodes((c) => ({ ...c, [z.id]: e.target.value })); setWrong(null) }} />{no && done && <small className={u.wrong} role="alert">{no}</small>}</span></label>
            ) })}
          </div>
          <p>Nexus checks the last number. No bar code? Ask Amazon to sell without one.</p>
          {problem}
          <span className={s.popBtns}><Button type="submit" size={size} touch={touch} variant="primary" heldReason={held ?? wait ?? (!typed.length ? 'Type a bar code first.' : bad ? codeProblem(bad[1]) : null)}>Save {typed.length || row.noCode.length}</Button><Button type="button" size={size} touch={touch} heldReason={held ?? (row.brand ? null : 'Amazon asks for a brand. Give the product its brand first.')} onClick={onAmazon}>Ask Amazon</Button></span>
        </form>
      )}
      {fact === 'text' && <><h3>Text for {name}</h3><p>AI writes it from the facts of the product. You read it before it is saved.</p><span className={s.popBtns}><Button asChild size={size} touch={touch} variant="primary"><Link href={textsFor([row.id])}><Sparkles size={13} aria-hidden /> Write with AI</Link></Button><Button asChild size={size} touch={touch}><Link href={`${studio(row.id)}?tab=sheet`}><PencilLine size={13} aria-hidden /> Type it myself</Link></Button></span></>}
      {fact === 'photo' && (
        <>
          <h3>Photo</h3>
          {row.suggest.photos?.length
            ? <><p>Nexus found {row.suggest.photos.length === 1 ? '1 photo' : `${row.suggest.photos.length} photos`} in your library with “{row.sku}” in the name.</p><span className={u.photos}>{row.suggest.photos.slice(0, 5).map((p) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={p.id} src={p.url} alt="" />))}</span></>
            : <p>No photo in your library has “{row.sku}” in its name.</p>}
          {problem}
          <span className={s.popBtns}>{!!row.suggest.photos?.length && <Button size={size} touch={touch} variant="primary" heldReason={held ?? wait} onClick={() => void save({ photoIds: row.suggest.photos!.map((p) => p.id) })}><Images size={13} aria-hidden /> Take {row.suggest.photos.length === 1 ? 'it' : `the ${row.suggest.photos.length}`}</Button>}<Button asChild size={size} touch={touch}><Link href={`${studio(row.id)}?tab=images`}><ImagePlus size={13} aria-hidden /> Upload</Link></Button></span>
        </>
      )}
      {fact === 'price' && (
        <form className={u.form} onSubmit={(e) => { e.preventDefault(); if (priceCents && !busy && !held) void save({ priceCents }) }}>
          <h3>Price{row.noPrice && row.noPrice < row.sizes ? ` for ${row.noPrice} of ${row.sizes} sizes` : ''}</h3>
          <Input size={size} touch={touch} autoFocus prefix={page.currency === 'EUR' ? '€' : page.currency} inputMode="decimal" aria-label="Price" placeholder="0,00" value={text} onChange={(e) => setText(e.target.value)} />
          <p>{row.costCents !== null ? `It costs you ${money(row.costCents)}.` : 'The cost is not known.'}{keep ? ` You keep about ${money(keep.keepCents)} on ${page.keep!.place}.` : ''}{row.live.length ? ' It is on sale already: the price goes to the channel.' : ''}</p>
          {problem}
          <span className={s.popBtns}><Button type="submit" size={size} touch={touch} variant="primary" heldReason={held ?? wait ?? (priceCents ? null : priceCents === undefined ? NOT_AN_AMOUNT : 'Type a price first.')}>Save</Button></span>
        </form>
      )}
      {fact === 'brand' && <><h3>Brand</h3>{page.brand && !other
        ? <><p>{page.brand.of} of your {page.brand.all} products have the brand {page.brand.name}.</p>{problem}<span className={s.popBtns}><Button size={size} touch={touch} variant="primary" heldReason={held ?? wait} onClick={() => void save({ value: page.brand!.name })}>Take “{page.brand.name}”</Button><Button size={size} touch={touch} onClick={() => setOther(true)}>Another one</Button></span></>
        : <>{problem}{pick(page.brands, 'Brand', (v) => v)}</>}</>}
      {fact === 'type' && <><h3>Kind of product</h3>{row.suggest.type && !other
        ? <><p>From the name, Nexus thinks: {kindWord(row.suggest.type)}.</p>{problem}<span className={s.popBtns}><Button size={size} touch={touch} variant="primary" heldReason={held ?? wait} onClick={() => void save({ value: row.suggest.type })}>Take “{kindWord(row.suggest.type)}”</Button><Button size={size} touch={touch} onClick={() => setOther(true)}>Another one</Button></span></>
        : <>{problem}{pick(page.types, 'Kind of product', kindWord)}</>}</>}
      {fact === 'name' && (
        <form className={u.form} onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busy && !held) void save({ value: text.trim() }) }}>
          <h3>Name</h3><Input size={size} touch={touch} autoFocus aria-label="Name" placeholder="What is it?" value={text} onChange={(e) => setText(e.target.value)} />{problem}
          <span className={s.popBtns}><Button type="submit" size={size} touch={touch} variant="primary" heldReason={held ?? wait ?? (text.trim() ? null : 'Type a name first.')}>Save</Button><Button asChild size={size} touch={touch} variant="quiet"><Link href={studio(row.id)}>Open the studio <ExternalLink size={12} aria-hidden /></Link></Button></span>
        </form>
      )}
    </div>
  )
}
