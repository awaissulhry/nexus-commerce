import { useEffect, useRef, type RefObject } from 'react'
import { runSeconds } from '../seconds'

/**
 * The seconds of one message (../seconds.ts), from the moment it is drawn, and who is at it: the mouse that came to it, or the keyboard in it. `inside`: what
 * stands in the message; the whole box of the design system counts. `over`: the message is gone, so what waited with it goes.
 */
export function useSeconds(inside: RefObject<HTMLElement | null>, ms: number, onHere: (here: boolean) => Promise<boolean>, onTime: () => void, over: boolean): void {
  const latest = useRef({ onHere, onTime })
  latest.current = { onHere, onTime }
  const end = useRef<() => void>(() => undefined)

  useEffect(() => {
    const seconds = runSeconds({ ms, onHere: (here) => latest.current.onHere(here), onTime: () => latest.current.onTime() })
    let mouse = false
    let keyboard = false
    const box = () => inside.current?.closest('.nds-toast') ?? null
    // The mouse MOVES over it: a message that appears under one that only lies there (where "Confirm" was) has nobody at it. A finger rests on nothing.
    const move = (event: PointerEvent) => {
      mouse = event.pointerType !== 'touch' && !!box()?.contains(event.target as Node | null)
      seconds.at(mouse || keyboard)
    }
    const away = () => {
      mouse = false
      seconds.at(keyboard)
    }
    const focus = () => {
      keyboard = !!box()?.contains(document.activeElement)
      seconds.at(mouse || keyboard)
    }
    // Where the focus goes is known a moment after it left.
    const blur = () => setTimeout(focus)
    document.addEventListener('pointermove', move)
    document.documentElement.addEventListener('pointerleave', away)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', blur)
    end.current = () => {
      document.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', away)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', blur)
      seconds.end()
    }
    return () => end.current()
    // Once for each message: its time never changes.
  }, [])
  useEffect(() => {
    if (over) end.current()
  }, [over])
}
