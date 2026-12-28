'use client'

/**
 * ISR v2 ST-16 — the Export tab (board S11b "Export tab"): the location · Stock CSV · Stock XLSX · Movements CSV ·
 * Stock sync workbook (Sync control's Excel round trip).
 *
 * The stock file of one location holds its stock with Follow and Buffer, ready to edit and import back with SET. "All own
 * locations" is one file with a line per product and three columns per warehouse: to read, not to import (a file is imported
 * into one location). Movements CSV with all locations is the whole ledger.
 */
import { useState } from 'react'
import { Download } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Select } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { stockHref } from '../_lib/stockRoutes'
import { allStockExportPath, download, movementsExportPath, stockExportPath } from './importApi'
import type { StockLocation } from './importModel'
import s from './import.module.css'

const ALL = '__all__'

export function ExportTab({ locations, defaultCode, phone }: { locations: readonly StockLocation[]; defaultCode: string; phone: boolean }) {
  const [code, setCode] = useState(defaultCode)
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const loc = locations.find((l) => l.code === code) ?? null
  const all = code === ALL
  const held = busy ? 'Preparing the file…' : !loc && !all ? 'Pick a location first' : null
  const name = loc?.code ?? 'all-locations'
  const get = async (what: string, path: string, name: string) => {
    setBusy(what)
    const err = await download(path, name)
    setBusy(null)
    setFailed(err)
  }
  const day = new Date().toISOString().slice(0, 10)
  return (
    <div className={s.cardBody}>
      <div className={s.exportRow}>
        <Select size="sm" touch={phone} className={s.locSelect} aria-label="Location" value={code} onChange={(e) => setCode(e.target.value)}>
          <option value={ALL}>All own locations, one file</option>
          {locations.map((l) => <option key={l.code} value={l.code}>{l.code} — {l.name}</option>)}
        </Select>
        <Button size="sm" touch={phone} heldReason={held} onClick={() => void get('csv', loc ? stockExportPath(loc.code, 'csv') : allStockExportPath('csv'), `stock-${name}-${day}.csv`)}><Download size={14} aria-hidden /> Stock CSV</Button>
        <Button size="sm" touch={phone} heldReason={held} onClick={() => void get('xlsx', loc ? stockExportPath(loc.code, 'xlsx') : allStockExportPath('xlsx'), `stock-${name}-${day}.xlsx`)}><Download size={14} aria-hidden /> Stock XLSX</Button>
        <Button size="sm" touch={phone} heldReason={held} onClick={() => void get('moves', movementsExportPath(loc?.id ?? null), `stock-movements-${name}-${day}.csv`)}><Download size={14} aria-hidden /> Movements CSV</Button>
        <Button size="sm" variant="link" touch={phone} asChild><Link href={stockHref('syncControl', { excel: '1' })}>Stock sync workbook</Link></Button>
      </div>
      {failed && <Banner tone="danger" title="The file did not come" onDismiss={() => setFailed(null)}>{failed}</Banner>}
      <p className={s.foot}>
        {all
          ? 'All own locations: one line per product with on hand, reserved and available, all together and per warehouse. It is a file to read: to change numbers with a file, take the file of one location, because an import goes into one location.'
          : 'Stock per location: our own warehouse with SKU, quantity, reserved, available, Follow and Buffer — edit it and import it back with SET.'}
        {' '}Amazon FBA is never in it and never written. Movements CSV = the ledger of {all ? 'all locations' : 'that location'} (up to 50 000 rows; use Stock › Movements to filter a bigger one).
      </p>
    </div>
  )
}
