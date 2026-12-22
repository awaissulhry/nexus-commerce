'use client'

import { useState } from 'react'
import { PackageCheck, Search } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { Coming } from '../api'
import { useStockWords } from '../../words'

/** "Goods came in…": which order they belong to, or none. Who stands with the driver at the door types the supplier or the number. */
export function PickWindow({ rows, onPick, onLoose, onClose }: { readonly rows: readonly Coming[]; readonly onPick: (purchaseOrderId: string) => void; readonly onLoose: () => void; readonly onClose: () => void }) {
  const t = useStockWords()
  const [q, setQ] = useState('')
  const wanted = q.trim().toLowerCase()
  const shown = rows.filter((row) => wanted === '' || `${row.supplier.name} ${row.number} ${row.first.map((thing) => thing.name).join(' ')}`.toLowerCase().includes(wanted))
  return (
    <WindowShell open onClose={onClose} width={520} icon={PackageCheck} tone="emerald" title={t('pick.title')} subtitle={t('pick.hint')} more={<Button onClick={onLoose}>{t('deliveries.loose')}</Button>}>
      <div className="fw-bn-stack">
        {rows.length > 6 ? <Input type="search" autoFocus leadingIcon={<Search size={13} aria-hidden />} aria-label={t('find')} placeholder={t('find')} value={q} onChange={(event) => setQ(event.target.value)} /> : null}
        {shown.length === 0 ? <p className="fw-bn-hint">{t(rows.length === 0 ? 'deliveries.nothing' : 'noMatch')}</p> : null}
        <ul className="fw-bn-picks">
          {shown.map((row) => (
            <li key={row.purchaseOrderId}>
              <Button block wrap onClick={() => onPick(row.purchaseOrderId)}>
                {row.supplier.name} · {row.number} · {t('things', { count: row.things })}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </WindowShell>
  )
}
