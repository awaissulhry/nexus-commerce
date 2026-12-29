'use client'

import { useCallback, useEffect, useReducer, useRef } from 'react'
import { useToast } from '@nexus/ui/components'
import type { Translate } from '../i18n/messages'
import { formHand, type FormHand, type SameField } from './form'
import { STANDS_MS } from './use-typed-field'
import { TheirsBar } from './view/TheirsBar'
import { useTypedWords } from './words'

const HELD_MS = 500

function said(value: unknown, t: Translate): string {
  if (typeof value === 'boolean') return t(value ? 'yes' : 'no')
  const words = Array.isArray(value) ? value.join(', ') : String(value ?? '').trim()
  return words || t('empty')
}

export interface TypedFormAsk<T extends object> {
  /** What the server says now; null: not read yet. */
  readonly read: T | null
  /** What the form starts from instead (a sample). */
  readonly seed?: T | null | undefined
  /** Another record: the form starts again. */
  readonly of?: string
  readonly same?: SameField<T>
  /** A field and what stands there ("City", "Prato"), for the message; a switch is said yes or no, a list one after the other. */
  readonly named: (field: keyof T & string, says: T) => readonly [label: string, value: unknown]
  /** Sends it; false: not taken. */
  readonly onSave: (draft: T) => Promise<boolean> | void | undefined
}

export interface TypedForm<T extends object> {
  readonly draft: T | null
  readonly setDraft: (next: T | ((current: T) => T)) => void
  /** Save: writes, or says first what somebody else wrote meanwhile. */
  readonly save: () => void
  /** The same for a table whose rows are saved one by one: it asks about the fields of this row only. */
  readonly saveOnly: (only: (field: keyof T & string) => boolean) => void
  readonly discard: () => void
}

/** A form that saves with a button and keeps what a person typed when the record is read again (./form.ts has the rule). */
export function useTypedForm<T extends object>({ read, seed, of = '', same, named, onSave }: TypedFormAsk<T>): TypedForm<T> {
  const t = useTypedWords()
  const { toast } = useToast()
  const [, draw] = useReducer((n: number) => n + 1, 0)
  const at = useRef<{ of: string; seed: T | null | undefined; read: T | null; hand: FormHand<T> | null } | null>(null)
  const bar = useRef<(() => void) | null>(null)
  const toldAt = useRef(0)
  // While drawing, so the page never shows one picture of the old record in the new one's form.
  const was = at.current
  if (!was || was.of !== of || was.seed !== seed || !was.hand) at.current = { of, seed, read, hand: read ? formHand(read, seed, same) : null }
  else if (read && was.read !== read) {
    was.hand.reads(read)
    was.read = read
  }
  const now = useRef({ named, onSave, read })
  now.current = { named, onSave, read }
  const endBar = useCallback(() => {
    bar.current?.()
    bar.current = null
  }, [])
  useEffect(() => endBar, [endBar, of])

  const setDraft = useCallback(
    (next: T | ((current: T) => T)) => {
      const hand = at.current?.hand
      if (!hand) return
      hand.types(typeof next === 'function' ? next(hand.draft()) : next)
      draw()
    },
    [],
  )
  const discard = useCallback(() => {
    endBar()
    at.current?.hand?.discards()
    draw()
  }, [endBar])
  /** `sure`: the person pressed the answer itself. */
  const write = useCallback((sure: boolean, only: (field: keyof T & string) => boolean = () => true) => {
    const hand = at.current?.hand
    // The keys of Save held a little long are one press: what they were just told, they have not read yet.
    // Each of them counts from the last: a keyboard may send its first repeat only after the half second.
    if (!hand) return
    if (!sure && Date.now() - toldAt.current < HELD_MS) {
      toldAt.current = Date.now()
      return
    }
    endBar()
    const both = hand.both().filter(only)
    if (hand.presses(only) === 'told') {
      const says = now.current.read!
      toldAt.current = Date.now()
      toast(
        <TheirsBar
          said={t('form', { list: both
            .map((field) => now.current.named(field, says))
            .map(([label, value]) => `${label}: ${said(value, t)}`)
            .join(' · ') })}
          mine={t('mine')}
          theirs={t('theirs')}
          onMine={() => write(true, only)}
          onTheirs={() => {
            hand.takesTheirs()
            draw()
          }}
          onReady={(over) => {
            bar.current = over
          }}
          keys={false}
        />,
        'danger',
        { duration: STANDS_MS },
      )
      return
    }
    const answer = now.current.onSave(hand.draft())
    if (!answer) return hand.answers(undefined)
    void answer
      .catch(() => false)
      .then((ok) => {
        hand.answers(ok)
        draw()
      })
  }, [endBar, t, toast])

  const save = useCallback(() => write(false), [write])
  const saveOnly = useCallback((only: (field: keyof T & string) => boolean) => write(false, only), [write])

  return { draft: at.current?.hand?.draft() ?? null, setDraft, save, saveOnly, discard }
}
