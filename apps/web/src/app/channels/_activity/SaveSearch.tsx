'use client'

import { useEffect, useState } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { send } from '../_lib/api'

/** Give the filters on the screen a name. Everybody in the business finds it beside the chips. */
export function SaveSearch({ open, params, onClose, onDone }: { open: boolean; params: Record<string, string>; onClose: () => void; onDone: (words: string) => void }) {
  const [name, setName] = useState(''), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setName(''); setError(null) } }, [open])
  const save = async () => {
    if (!name.trim()) return
    setBusy(true)
    const { error: no } = await send('POST', '/sync-logs/saved-searches', { name: name.trim(), surface: 'activity', filters: params })
    setBusy(false)
    if (no) { setError(no); return }
    onDone(`“${name.trim()}” is saved. You find it beside the chips.`); onClose()
  }
  return (
    <Modal open={open} onClose={onClose} size="sm" busy={busy} title="Save this search" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving…' : name.trim() ? null : 'Type a name first'} onClick={() => void save()}>Save</Button></>}>
      <Field label="Name" error={error ?? undefined}><Input autoFocus value={name} maxLength={60} placeholder="Failed prices on eBay" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} /></Field>
    </Modal>
  )
}
