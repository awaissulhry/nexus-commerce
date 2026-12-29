'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { PackageX } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { Input } from '@nexus/ui/primitives'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { useStockWords } from '../words'
import { closeNote, takeNoteBack, type DoorNote } from './api'

/** "Not ours…" about a note at the door, with a word that stays on it; and one's own note taken back. */
export function useNotOurs({ api, onChanged }: { readonly api: ApiClient; readonly onChanged: () => void }) {
  const t = useStockWords()
  const { toast } = useToast()
  const [state, setState] = useState<{ readonly note: DoorNote; readonly word: string; readonly busy: boolean; readonly failed: boolean } | null>(null)
  const key = useRef(newIdempotencyKey())
  const open = useCallback((note: DoorNote) => {
    key.current = newIdempotencyKey()
    setState({ note, word: '', busy: false, failed: false })
  }, [])
  const press = async () => {
    if (!state || state.busy || state.word.trim() === '') return
    setState({ ...state, busy: true, failed: false })
    try {
      await closeNote(api, state.note, state.word.trim(), key.current)
      setState(null)
      toast(t('notes.ended.SENT_BACK', { supplier: state.note.supplier.name }), 'success')
    } catch {
      key.current = newIdempotencyKey()
      setState((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
    onChanged()
  }
  const takeBack = async (note: DoorNote) => {
    await takeNoteBack(api, note, newIdempotencyKey()).then(
      () => toast(t('notes.ended.TAKEN_BACK', { supplier: note.supplier.name }), 'success'),
      () => toast(t('notes.failed'), 'danger'),
    )
    onChanged()
  }
  const element: ReactNode = state ? (
    <WindowShell
      open
      onClose={() => (state.busy ? undefined : setState(null))}
      width={520}
      icon={PackageX}
      tone="slate"
      title={t('notes.notOursTitle', { supplier: state.note.supplier.name })}
      subtitle={t('notes.notOursHint')}
      closeHeld={state.busy ? t('busy') : null}
      act={{ words: t('notes.notOursPress'), onAct: () => void press(), held: state.word.trim() === '' ? t('notes.notOursHeld') : null, busy: state.busy }}
    >
      {state.failed ? <Banner tone="danger" title={t('notes.failed')} /> : null}
      <Field label={t('notes.notOursWord')}>
        <Input autoFocus value={state.word} maxLength={500} onChange={(event) => setState({ ...state, word: event.target.value })} />
      </Field>
    </WindowShell>
  ) : null
  return { open, takeBack, element }
}
