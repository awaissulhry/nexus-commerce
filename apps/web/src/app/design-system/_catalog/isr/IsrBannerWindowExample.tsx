'use client'
import { useState } from 'react'
import { Button } from '@/design-system/primitives'
import { OfflineBanner } from '@/design-system/floor'
import { DetailModal } from '@/design-system/patterns'

/**
 * OfflineBanner on a phone (I48: the sentence under the title, "3 waiting" on its own line; back online, the refusal
 * with the server's sentence and its button) and DetailModal's list label ("Receiving · 1 of 3", I12). Verify light and
 * dark, 1440 and 390 px. Keyboard: Open the window, ▲ ▼ walk the list, the counter names the list.
 */
const IDS = ['PO-2026-0412', 'PO-2026-0405', 'PO-2026-0391']

export function IsrBannerWindowExample() {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState(IDS[0])
  return (
    <div style={{ display: 'grid', gap: 'var(--nds-space-12)', maxWidth: 390 }}>
      <OfflineBanner
        online={false}
        pending={3}
        offlineLabel="Offline"
        sendingLabel="Sending"
        pendingLabel={() => 'waiting'}
        description="Keep counting. Saves wait on this phone and send by themselves, oldest first."
        countPlacement="below"
      />
      <OfflineBanner
        online
        pending={0}
        refused={1}
        offlineLabel="Offline"
        sendingLabel="Sending"
        pendingLabel={() => 'waiting'}
        refusedLabel={() => '2 sent · 1 refused'}
        description={<b>GALE-JKT-BLK-XL changed meanwhile: it now shows 7 received. Nothing was booked for it.</b>}
        queueLabel="Load the new numbers"
        onOpenQueue={() => undefined}
        countPlacement="below"
      />
      <div>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Open a shipment window
        </Button>
      </div>
      <DetailModal
        open={open}
        onClose={() => setOpen(false)}
        title={current}
        subtitle="Dongguan Riders Gear Co. → IT-MAIN"
        nav={{ ids: IDS, current, onGo: setCurrent, noun: 'shipment', listLabel: 'Receiving' }}
      >
        <p>The counter in the header names the list the window walks.</p>
      </DetailModal>
    </div>
  )
}
