'use client'

/** Families › Found by Nexus: sizes that belong together, the surest first, each with WHY. A press only collects the change. */
import { useState } from 'react'
import { Check, Pencil, TriangleAlert, X } from 'lucide-react'
import { EmptyState, useNarrow } from '@/design-system/components'
import { Button, FilterChip, Pill } from '@/design-system/primitives'
import { plural } from '../../../products/_tabs/places'
import { Pic } from './Look'
import { sureWord, type Change, type FamilyView, type Found } from './model'
import s from './families.module.css'

const WORDS = ['Very sure', 'Sure', 'Look first'] as const

export function FoundList({ found, families, taken, held, onTake, onChange, onBack, onNo }: { found: readonly Found[]; families: readonly FamilyView[]; taken: readonly Change[]; held: string | null; onTake: (groups: readonly Found[]) => void; onChange: (g: Found) => void; onBack: (g: Found) => void; onNo: (g: Found) => void }) {
  const narrow = useNarrow(), [word, setWord] = useState<string | null>(null)
  const on = (g: Found) => g.looseIds.every((id) => taken.some((c) => c.productId === id))
  const very = found.filter((g) => sureWord(g.sure) === 'Very sure'), rows = found.filter((g) => !word || sureWord(g.sure) === word)
  const size = narrow ? 'md' as const : 'sm' as const
  return (
    <div className={s.side}>
      <div className={s.bar} role="group" aria-label="Show less">
        <FilterChip pressed={!word} count={found.length} onClick={() => setWord(null)}>All</FilterChip>
        {WORDS.map((w) => <FilterChip key={w} pressed={word === w} count={found.filter((g) => sureWord(g.sure) === w).length} onClick={() => setWord(word === w ? null : w)}>{w}</FilterChip>)}
        <span className={s.push}><Button size={size} touch={narrow} variant="primary" heldReason={held ?? (!very.length ? 'None is very sure.' : very.every(on) ? 'They are collected already.' : null)} onClick={() => onTake(very)}><Check size={13} aria-hidden /> Collect all {very.length || ''} very sure</Button></span>
      </div>
      <div className={s.scroll}>
        {rows.map((g) => {
          const f = families.find((x) => x.id === g.familyId), n = g.looseIds.length, w = sureWord(g.sure), lit = Math.max(1, Math.round((g.sure / 100) * 5)), name = [g.name, g.colour].filter(Boolean).join(', ')
          return (
            <article key={g.key} className={s.group} data-taken={on(g) || undefined} aria-label={name}>
              <div className={s.what}>
                <Pic src={g.photo} />
                <div className={s.min0}>
                  <h3>{name}</h3>
                  <span className={s.into}>{plural(n, 'loose size')} {f ? <>into the family <b>{f.name}</b></> : <Pill tone="info" size="sm">new family</Pill>}</span>
                  <span className={s.sizes}>{g.sizes.map((z) => <span key={z.id} className={s.size} data-s="ghost">{z.size}</span>)}{g.stay.map((z) => <span key={z.id} className={s.size} data-s="held" data-stay="" title={z.held}>{z.size}</span>)}{f && <span className={s.fits}>+ {plural(f.sizeCount, 'size')} that {f.sizeCount === 1 ? 'is' : 'are'} there</span>}</span>
                </div>
              </div>
              <ul className={s.why}>
                {g.why.map((x) => <li key={x}><Check size={14} aria-hidden />{x}</li>)}
                {g.look.map((x) => <li key={x} data-warn><TriangleAlert size={14} aria-hidden />{x}</li>)}
              </ul>
              <div className={s.sure}><b>{w}</b><span className={s.meter} role="img" aria-label={`${g.sure} of 100`}>{[1, 2, 3, 4, 5].map((i) => <i key={i} data-on={i <= lit ? (g.sure >= 90 ? 'high' : g.sure >= 80 ? 'mid' : 'low') : undefined} />)}</span><span className={s.fits}>{g.sure} of 100</span></div>
              <div className={s.acts}>
                {on(g) ? <><Pill tone="warning" dot>Collected</Pill><Button size={size} touch={narrow} onClick={() => onBack(g)}>Take back</Button></> : (
                  <>
                    <Button size={size} touch={narrow} variant="primary" heldReason={held} onClick={() => onTake([g])}>{f ? (n === 1 ? 'Put it in' : `Put ${n} in`) : `Make a family of ${n}`}</Button>
                    <span className={s.pairBtns}>
                      <Button size={size} touch={narrow} heldReason={held} onClick={() => onChange(g)}><Pencil size={12} aria-hidden /> Change</Button>
                      <Button size={size} touch={narrow} heldReason={held} onClick={() => onNo(g)}><X size={13} aria-hidden /> No</Button>
                    </span>
                  </>
                )}
              </div>
            </article>
          )
        })}
        {!rows.length && <EmptyState title={found.length ? 'Nothing matches' : 'Nexus found nothing that belongs together'} description={found.length ? undefined : 'New loose sizes are compared each time you open this page.'} action={word ? <Button size="sm" onClick={() => setWord(null)}>Show all</Button> : undefined} />}
        <p className={s.foot}>Nexus compares names, SKUs, brand, kind and price. It never puts a family under another family, and never moves a product that is listed two times.</p>
      </div>
    </div>
  )
}
