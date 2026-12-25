'use client'

/** Sizes with stock that nobody bought in 30 days, the most sleeping money first, and the button that wakes them: a sale. */
import { useState, type ReactNode } from 'react'
import { EmptyState } from '@/design-system/components'
import { GridCard, GridSheetFooter, IdentityCell, SkuTag } from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { NotSoldRow } from '../_lib/answers'
import { count, euros0, plural, shortTitle } from '../_lib/words'
import { productHref } from '../_parts/parts'
import f from '../_parts/insights.module.css'
import s from './sales.module.css'

const STEP = 40

export function NotSold({ rows, all, chips, searchBox, about, narrow, onAll }: { rows: readonly NotSoldRow[]; all: number; chips: ReactNode; searchBox: ReactNode; about: ReactNode; narrow: boolean; onAll: () => void }) {
  const [most, setMost] = useState(STEP)
  const asleep = rows.reduce((sum, r) => sum + (r.asleep ?? 0), 0)
  const money = rows.some((r) => r.asleep !== undefined)
  const list = rows.length === 0
    ? <EmptyState title={all ? 'Nothing found' : 'Every size with stock was sold'} description={all ? 'No size with these words.' : 'In the last 30 days. Good.'} action={<Button onClick={onAll}>Show all products</Button>} />
    : (
      <ul className={s.notSold} aria-label="Not sold in 30 days">
        {rows.slice(0, most).map((r) => (
          <li key={r.productId} className={s.notRow}>
            <IdentityCell image={r.photo} title={<Link className={f.name} href={productHref(r.productId)!} title={r.name}>{shortTitle(r.name)}</Link>} sub={<>{r.size && `Size ${r.size} · `}<SkuTag>{r.sku}</SkuTag></>} />
            <span className={f.small}>{r.soldIn90Days ? `${r.soldIn90Days} sold in 90 days` : 'none sold in 90 days'}</span>
            <span className={f.num}>{count(r.stock)} in stock</span>
            {money && <span className={f.num}>{r.asleep == null ? <span className={f.unknown}>cost not known</span> : `${euros0(r.asleep)} asleep`}</span>}
            <Button size="sm" touch={narrow} asChild><Link href="/pricing/sales?new=sale">Start a sale</Link></Button>
          </li>
        ))}
        {rows.length > most && <li className={s.notMore}><Button size="sm" touch={narrow} onClick={() => setMost((n) => n + STEP * 3)}>Show more ({count(rows.length - most)} left)</Button></li>}
      </ul>
    )
  const words = <><b>{count(rows.length)}</b> {rows.length === 1 ? 'size' : 'sizes'}, 30 days</>
  if (narrow) return <div className={s.notPhone}><div className={s.phoneChips}>{chips}</div>{searchBox}<span className={f.small}>{plural(rows.length, 'size')}{money ? ` · ${euros0(asleep)} asleep` : ''}</span>{list}</div>
  return <GridCard toolbar={<GridToolbar count={words} wrap right={<>{about}{searchBox}</>}>{chips}</GridToolbar>} footer={rows.length ? <GridSheetFooter count={`${plural(rows.length, 'size')} with stock that nobody bought in 30 days${money && asleep > 0 ? ` · ${euros0(asleep)} asleep` : ''}`} /> : undefined}>{list}</GridCard>
}
