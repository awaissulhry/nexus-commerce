'use client'

import { useMemo, useRef, useState } from 'react'
import { FloorButton, ScanInput, type CameraScanner } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { useT } from '../../../lib/i18n/provider'
import { PackCamera, type CameraSaid } from '../../tasks/pack/phone/view/PackCamera'
import { scanGate } from '../model'
import { WAREHOUSE_NS } from './parts'
import './warehouse.css'

/**
 * The scan of a warehouse page on a phone: the camera is on, and stays on from the thing to its shelf, so a scan needs no press. A label that
 * is still before the lens counts once, also when the page went one step on meanwhile (else the thing would be read as its own shelf). A
 * label the camera cannot read is typed, behind one tap. Tucked away (a number is typed) it still knows the label before it.
 */
export function PhoneScan({ camera, resting, hint, said = null, tucked = false, inHand = null, label, onCode }: { readonly camera?: CameraScanner; readonly resting: boolean; readonly tucked?: boolean; /** What was scanned before: its label is no answer here. */ readonly inHand?: string | null; readonly hint: string; readonly said?: CameraSaid | null; readonly label: string; readonly onCode: (code: string) => void }) {
  const gate = useRef(scanGate())
  const rest = useRef(resting)
  rest.current = resting
  const hand = useRef(inHand)
  hand.current = inHand
  const once = useMemo<CameraScanner | undefined>(
    () => camera && { start: (video, found) => startWhenItCan(() => camera.start(video, (code) => (gate.current(code, rest.current, Date.now(), hand.current) ? found(code) : undefined))) },
    [camera],
  )
  return (
    <div className="fw-wh-phone-scan" data-tucked={tucked ? 'true' : undefined} aria-hidden={tucked || undefined}>
      <PackCamera camera={once} resting={false} hint={hint} said={said} label={label} onCode={onCode} />
      {tucked ? null : <TypeCode disabled={resting} onCode={onCode} />}
    </div>
  )
}

/** A camera whose code did not come (no network at its first start) starts by itself when the network is back; any other failure stands. */
export async function startWhenItCan(start: () => Promise<() => void>, net: Pick<Window, 'addEventListener'> & { readonly navigator: { readonly onLine: boolean } } = window): Promise<() => void> {
  try {
    return await start()
  } catch (problem) {
    if (net.navigator.onLine) throw problem
    await new Promise<void>((back) => net.addEventListener('online', () => back(), { once: true }))
    return start()
  }
}

/** A label that the camera cannot read: its number by hand, behind one tap. */
function TypeCode({ disabled, onCode }: { readonly disabled: boolean; readonly onCode: (code: string) => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const [open, setOpen] = useState(false)
  if (!open)
    return (
      <FloorButton size="md" variant="quiet" className="fw-wh-type" onClick={() => setOpen(true)}>
        {fw('type.press')}
      </FloorButton>
    )
  return <ScanInput label={t('type.label')} disabled={disabled} scannedLabel={(code) => t('type.read', { code })} onScan={(code) => onCode(code)} />
}
