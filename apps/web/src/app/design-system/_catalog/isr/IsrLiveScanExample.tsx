'use client'
import { LiveNote } from '@/design-system/patterns'
import { CameraScan } from '@/design-system/floor'
import { zxingCamera } from '../floor/zxingCamera'

/**
 * LiveNote (ISR v2, every list board) and CameraScan (I28, I47, S07P). Verify light and dark, 1440 and 390 px; the
 * Refresh button is 32 px (44 px with touch); every CameraScan button is 44 px. Keyboard: Refresh, then Scan.
 */
const AT = Date.parse('2026-12-14T09:42:00Z') // 10:42 in Rome
const noop = () => {}

export function IsrLiveScanExample() {
  return (
    <div style={{ display: 'grid', gap: 'var(--nds-space-12)' }}>
      <LiveNote updatedAt={AT} live now={AT + 30_000} onRefresh={noop} />
      <LiveNote updatedAt={AT} live={false} now={AT + 30_000} onRefresh={noop} />
      <LiveNote updatedAt={AT} live now={AT + 30 * 60_000} onRefresh={noop} />
      <LiveNote updatedAt={AT} live failed now={AT + 60_000} onRefresh={noop} />
      <LiveNote updatedAt={AT} live offline now={AT + 60_000} onRefresh={noop} touch />
      <LiveNote updatedAt={AT} live reading now={AT + 30_000} onRefresh={noop} />
      <LiveNote updatedAt={null} live reading onRefresh={noop} />
      <div style={{ maxWidth: 390 }}>
        <CameraScan onScan={noop} stayOpen scanner={zxingCamera} typed={{ label: 'Type the SKU' }} />
      </div>
    </div>
  )
}
