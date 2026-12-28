'use client'

/** The views of a list as chips: the fixed ones with their counts, the person's own ones after them, and "Save this view". */
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Field, Modal, useToast } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { UndoWords } from '../../insights/_parts/UndoWords'
import type { OwnView } from '../_lib/allQuery'
import type { OwnViews } from '../_lib/useOwnViews'

export function SaveView({ own, query, columns, current, onGone, held }: { own: OwnViews; query: Record<string, string>; columns: string[]; /** The own view on the screen. */ current: OwnView | null; onGone: () => void; held: string | null }) {
  const { toast } = useToast()
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const save = async () => {
    const words = name!.trim()
    if (!words || busy) return
    setBusy(true)
    const wrong = await own.add(words, query, columns)
    setBusy(false)
    if (wrong) { setProblem(wrong); return }
    setName(null)
    toast(`View “${words}” is saved. Only you see it.`, 'success')
  }
  const remove = async (view: OwnView) => {
    const wrong = await own.remove(view)
    if (wrong) { toast(wrong, 'danger'); return }
    onGone()
    toast(<UndoWords words={`View “${view.name}” is gone.`} undo={() => own.add(view.name, view.query, view.columns ?? columns)} />, 'success', { duration: 10_000 })
  }
  return (
    <>
      {current ? <Button size="xs" variant="quiet" heldReason={current.shared ? 'An old view that all people share. It stays' : null} onClick={() => void remove(current)}><Trash2 size={12} aria-hidden />Delete “{current.name}”</Button>
        : <Button size="xs" variant="quiet" heldReason={held} onClick={() => { setProblem(null); setName('') }}>Save this view</Button>}
      {name !== null && (
        <Modal open onClose={() => setName(null)} size="sm" sheet title="Save this view" subtitle="The view, the search, the filters, the sort and the columns. Only you see it."
          footer={<><Button onClick={() => setName(null)}>Close</Button><Button variant="primary" heldReason={busy ? 'Saving…' : name.trim() ? null : 'Give it a name first'} onClick={() => void save()}>Save</Button></>}>
          <Field label="Name" error={problem ?? undefined}><Input value={name} data-autofocus maxLength={60} placeholder="eBay to Germany" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} /></Field>
        </Modal>
      )}
    </>
  )
}
