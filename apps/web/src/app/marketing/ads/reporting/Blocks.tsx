'use client'

/** The blocks of a part of Reporting: a person shows them, orders them and makes them wider. Kept in this browser, and in a saved view. */
import { useEffect, useState, type ReactNode } from 'react'
import { PREFERENCES_DEFAULTS, PreferencesModal, SectionLayout, defaultSectionLayout, type SectionSpec } from '@/design-system/patterns'
import type { SectionLayoutValue } from '@/design-system/patterns/SectionLayout'
import { Button, Checkbox } from '@/design-system/primitives'
import { readBlocks, writeBlocks } from './blocksMemory'
import { TAB_PREFIX } from './views'

export type { SectionSpec }
export function Blocks({ tab, specs, arrange, children }: { tab: string; specs: readonly SectionSpec[]; arrange: boolean; children: Record<string, ReactNode> }) {
  const key = `${TAB_PREFIX[tab]}blocks`, [v, setV] = useState<SectionLayoutValue>(() => defaultSectionLayout(specs)), [order, setOrder] = useState(false)
  // After the first drawing: on the server there is no memory of a browser.
  useEffect(() => { setV(readBlocks(key, specs)) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (next: SectionLayoutValue) => { setV(next); writeBlocks(key, next, specs) }
  return (
    <>
      {arrange && <div className="ads-i-arrange"><b>Show</b>{specs.map((s) => <Checkbox key={s.id} label={s.label} checked={v.order.includes(s.id)} disabled={s.locked} onChange={(e) => set({ ...v, order: e.target.checked ? [...v.order, s.id] : v.order.filter((x) => x !== s.id) })} />)}
        <span className="ads-grow" /><Button size="sm" onClick={() => setOrder(true)}>Change the order…</Button><Button size="sm" onClick={() => set(defaultSectionLayout(specs))}>As it was</Button></div>}
      {order && <PreferencesModal open onClose={() => setOrder(false)} title="Blocks of this page" listLabel="Blocks" showSticky={false} pageSizeChoices={[]} value={{ ...PREFERENCES_DEFAULTS, visibleColumns: v.order }} allColumns={specs.map((s) => ({ key: s.id, label: s.label, locked: s.locked }))} defaultVisible={defaultSectionLayout(specs).order} onConfirm={(n) => { set({ ...v, order: [...n.visibleColumns] }); setOrder(false) }} />}
      <SectionLayout className="ads-i-blocks" sections={specs} value={v} onChange={set} editing={arrange}>{children}</SectionLayout>
    </>
  )
}
