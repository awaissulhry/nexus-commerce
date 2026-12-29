'use client'

/**
 * Settings › Catalog set-up › Families: which attributes a kind of product has. A family can stand under another one and takes over
 * everything from above. A press on a line opens the family. New build of 25 December 2026; every action of the page before is here
 * (Delete stands on the family's own page), and new: the tree, search, and a new family opens at once for its attributes.
 */
import { useMemo, useState } from 'react'
import { ListTree, Plus } from 'lucide-react'
import { Banner, EmptyState } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { PlainList, type PlainColumn } from '../../../_shared/plain-list/PlainList'
import { useRead } from '../../../channels/_lib/api'
import { partStyles as p } from '../../_parts/Lines'
import { FamilyWindow, type FamilyAsk } from './FamilyWindow'
import { familiesShown, type FamilyInTree, type FamilyRow } from './familiesModel'
import c from './families.module.css'

const hrefOf = (id: string) => `/settings/pim/families/${id}`
const COLUMNS: PlainColumn<FamilyInTree>[] = [
  { id: 'name', head: 'Family', grow: 1.6, min: 240, phone: 'title', draw: (f) => <span className={p.name} style={{ paddingInlineStart: `${f.depth * 20}px` }}><Link className={c.link} href={hrefOf(f.id)} title={f.description ?? undefined}>{f.label}</Link><span className={`${p.sub} ${p.mono}`}>{f.code}</span></span> },
  { id: 'words', head: 'What belongs in it', grow: 1.4, min: 160, draw: (f) => (f.description ? <span title={f.description}>{f.description}</span> : <span className={p.quiet}>—</span>) },
  { id: 'attributes', head: 'Own attributes', width: 124, number: true, help: 'Without those it takes over from above', draw: (f) => f._count?.familyAttributes ?? 0 },
  { id: 'products', head: 'Products', width: 96, number: true, draw: (f) => (f._count?.products ?? 0).toLocaleString('en-GB') },
  { id: 'under', head: 'Families under it', width: 134, number: true, draw: (f) => f._count?.childFamilies || <span className={p.quiet}>—</span> },
]

export default function FamiliesClient() {
  const router = useRouter(), read = useRead<{ families: FamilyRow[] }>('/families'), [search, setSearch] = useState(''), [open, setOpen] = useState<FamilyAsk | null>(null)
  const all = read.data?.families ?? null, rows = useMemo(() => all && familiesShown(all, search), [all, search])
  const add = <Button size="sm" variant="primary" onClick={() => setOpen({ row: null })}><Plus size={13} aria-hidden /> New family</Button>
  const empty = read.error && !all ? <EmptyState title="The families could not be read" description={read.error} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>} />
    : all?.length === 0 ? <EmptyState icon={<ListTree size={20} aria-hidden />} title="No family yet" description="A family says which facts its products need, for example “Jackets”: material, armour, CE class." action={add} />
      : <EmptyState title="No family found" action={<Button size="sm" onClick={() => setSearch('')}>Show all families</Button>} />
  return (
    <div id="set-families" className={p.stack}>
      {read.error && all && <Banner tone="warning" title="Could not read again" action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>}>{read.error} You see what was read before.</Banner>}
      <PlainList label="Families" noun={['family', 'families']} rows={read.error && !all ? [] : rows} of={all?.length} rowId={(f) => f.id} columns={COLUMNS} onOpen={(f) => router.push(hrefOf(f.id))} opens="open the family" empty={empty}
        search={<Input type="search" size="sm" aria-label="Find a family" placeholder="Find a family" value={search} onChange={(e) => setSearch(e.target.value)} />} tools={<><Button size="sm" asChild><Link href="/catalog/organize">Put products into families</Link></Button>{add}</>} />
      <FamilyWindow open={open} families={all ?? []} onClose={() => setOpen(null)} onSaved={(id) => { setOpen(null); router.push(hrefOf(id)) }} />
    </div>
  )
}
