'use client'

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type RefObject } from 'react'
import { useToast } from '@nexus/ui/components'
import { fieldHand, type FieldHand, type HalfTyped } from './field'
import { TheirsBar } from './view/TheirsBar'
import { useTypedWords } from './words'

/** Longer than anybody waits: the message ends itself when it is answered. */
const STANDS_MS = 10 * 60_000

export interface TypedFieldAsk {
  /** The field's name, as a screen reader says it: a message that comes later says which field it is about. */
  readonly what: string
  /** What the server says, in the field's own words. */
  readonly says: string
  /** Writes it; false: refused (the page says why), and it stays typed. */
  readonly onWrite: (text: string) => Promise<boolean>
  /** The typed words as the server would say them ("540,5" → "540.50"), so that the same is known as the same. Default: without the spaces round them. */
  readonly plain?: (text: string) => string
  /** How the message names what the server says ("€ 530.00"). Default: as the field does. */
  readonly named?: (says: string) => string
  /** Half typed words, by the field's `id`, for a field that its page draws anew. */
  readonly kept?: Map<string, HalfTyped>
  readonly id?: string
  /** A hand is at the field: the cursor is in it, or its words are not written yet (a list keeps its row where it is meanwhile). */
  readonly onHeld?: (held: boolean) => void
}

export interface TypedField {
  readonly text: string
  /** What is typed is not written: it was refused, or it waits for an answer. */
  readonly open: boolean
  readonly ref: RefObject<HTMLInputElement | null>
  readonly props: {
    readonly value: string
    readonly onChange: (event: ChangeEvent<HTMLInputElement>) => void
    readonly onFocus: () => void
    readonly onBlur: () => void
    readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  }
}

/**
 * A field that saves itself: leaving it or Enter writes, Esc puts back what the server says. What the server says meanwhile never comes under the hand
 * (./field.ts); when somebody else changed it, nothing is written and the message asks which one stands. A refused value stays typed.
 */
export function useTypedField({ what: name, says, onWrite, plain = (text) => text.trim(), named = (text) => text, kept, id = '', onHeld }: TypedFieldAsk): TypedField {
  const t = useTypedWords()
  const { toast } = useToast()
  const [half] = useState(() => kept?.get(id))
  const [text, setText] = useState(() => half?.text ?? says)
  const [open, setOpen] = useState(() => half?.waits ?? false)
  const ref = useRef<HTMLInputElement>(null)
  const handRef = useRef<FieldHand | null>(null)
  const hand = (handRef.current ??= fieldHand(says, half))
  /** The newest of everything, for a press and for an answer that comes later. */
  const now = useRef({ name, says, text, onWrite, plain, named, onHeld })
  now.current = { name, says, text, onWrite, plain, named, onHeld }
  /** What the server said when the field last took it over. */
  const taken = useRef(says)
  const bar = useRef<(() => void) | null>(null)
  const heldWas = useRef(false)
  const tellHeld = useCallback(() => {
    const held = !hand.free()
    if (held === heldWas.current) return
    heldWas.current = held
    now.current.onHeld?.(held)
  }, [hand])
  const endBar = useCallback(() => {
    bar.current?.()
    bar.current = null
  }, [])

  const shows = useCallback((value: string) => {
    taken.current = now.current.says
    now.current = { ...now.current, text: value }
    setText(value)
    setOpen(false)
  }, [])
  /** Takes over what the server says, when it says something new and no hand is at the field. */
  const follow = useCallback(() => {
    if (hand.free() && taken.current !== now.current.says) shows(now.current.says)
  }, [hand, shows])
  useEffect(follow, [says, follow])
  useEffect(() => endBar, [endBar])
  useEffect(() => {
    // Half typed when the page drew the field anew: it has the cursor again. Never written by itself: "77" may be on its way to "770".
    if (half?.inside) ref.current?.focus({ preventScroll: true })
  }, [half])

  const keep = useCallback(() => kept?.set(id, { text: now.current.text, began: hand.began(), inside: hand.inside(), waits: hand.waits() }), [kept, id, hand])

  const letGo = useCallback(() => {
    endBar()
    kept?.delete(id)
    hand.letsGo(now.current.says)
    shows(now.current.says)
    tellHeld()
  }, [endBar, kept, id, hand, shows, tellHeld])

  const end = useCallback(
    (how: 'enter' | 'leave'): boolean => {
      const { says: server, text: typed } = now.current
      const what = hand.ends(how, now.current.plain(typed), server)
      if (what === 'shows') follow()
      else if (what === 'waits') keep()
      else if (what === 'same') {
        kept?.delete(id)
        endBar()
        shows(server)
      } else if (what === 'told') {
        keep()
        endBar()
        setOpen(true)
        toast(
          <TheirsBar
            said={server === '' ? t('emptied', { what: now.current.name }) : t('changed', { what: now.current.name, now: now.current.named(server) })}
            mine={t('mine')}
            theirs={t('theirs')}
            onMine={() => void end('enter')}
            onTheirs={letGo}
            onReady={(over) => {
              bar.current = over
            }}
          />,
          'danger',
          { duration: STANDS_MS },
        )
      } else {
        kept?.delete(id)
        endBar()
        setOpen(false)
        void now.current.onWrite(typed).catch(() => false).then((ok) => {
          // They type again already: those words are the field's now.
          if (ok || hand.typed()) return
          hand.refused(now.current.says)
          now.current = { ...now.current, text: typed }
          setText(typed)
          setOpen(true)
          keep()
          tellHeld()
        })
      }
      tellHeld()
      return what !== 'told'
    },
    [hand, follow, keep, kept, id, endBar, shows, toast, t, letGo, tellHeld],
  )

  return {
    text,
    open,
    ref,
    props: {
      value: text,
      onChange: (event) => {
        hand.types(now.current.says)
        now.current = { ...now.current, text: event.target.value }
        endBar()
        keep()
        setText(event.target.value)
        setOpen(false)
        tellHeld()
      },
      onFocus: () => {
        hand.enters(now.current.says)
        tellHeld()
      },
      onBlur: () => void end('leave'),
      onKeyDown: (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          if (end('enter')) event.currentTarget.blur()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          letGo()
        }
      },
    },
  }
}
