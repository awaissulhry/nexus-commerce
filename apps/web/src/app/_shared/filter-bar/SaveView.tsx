'use client'

/** "Save as a view": asks for a name right there and saves what is on the screen in the page's own views. */
import { useId, useRef, useState } from 'react'

import { useToast } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'

import { Pop } from './FilterPop'
import type { FilterBarOptions } from './useFilterBar'
import styles from './filterBar.module.css'

export function SaveView({ view, variant }: { view: NonNullable<FilterBarOptions['saveView']>; variant?: 'link' }) {
  const { toast } = useToast()
  const host = useRef<HTMLSpanElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const close = (back: boolean) => {
    if (busy) return
    setOpen(false)
    if (back) host.current?.querySelector('button')?.focus({ preventScroll: true })
  }
  const save = async () => {
    const wanted = name.trim()
    if (!wanted || busy) return
    setBusy(true)
    try {
      await view.onSave(wanted)
      toast('View saved', 'success')
      setOpen(false)
      host.current?.querySelector('button')?.focus({ preventScroll: true })
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'danger')
    } finally { setBusy(false) }
  }
  return (
    <span ref={host}>
      <Button size="sm" variant={variant} heldReason={view.heldReason} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => { setName(''); setOpen(!open) }}>Save as a view</Button>
      {open && (
        <Pop anchor={host} id={id} label="Save as a view" onClose={close}>
          <form className={`nds-fbar-pop-form ${styles.form}`} onSubmit={(event) => { event.preventDefault(); void save() }}>
            <span className="nds-fbar-pop-label" aria-hidden>View name</span>
            <Input size="sm" aria-label="View name" placeholder="View name" value={name} readOnly={busy} onChange={(event) => setName(event.target.value)} />
            <span className={styles.formEnd}>
              <Button size="sm" onClick={() => close(true)}>Cancel</Button>
              <Button size="sm" variant="primary" type="submit" heldReason={busy ? 'Saving…' : name.trim() ? null : 'Give the view a name first'}>Save view</Button>
            </span>
          </form>
        </Pop>
      )}
    </span>
  )
}
