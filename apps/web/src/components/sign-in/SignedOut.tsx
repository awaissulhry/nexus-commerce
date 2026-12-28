'use client'

/**
 * The sign-in ended while a person works (or they signed out in another tab): one layer lies over the page, with the sign-in in it.
 * The page is not taken away, so what was typed is still there after the sign-in. Nobody can read it meanwhile: everything that
 * stands in the page is hidden (also for a screen reader, the search of the browser and a print), and its keys are dead.
 *
 * The layer itself is small and always there with the frame; the sign-in in it is read when it is needed. When even that cannot be
 * read (a new version of Nexus is online), the sign-in opens in a new tab, and this page comes back by itself after it.
 */
import { Component, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { createPortal } from 'react-dom'
import { LogIn } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import s from './signedOut.module.css'

const SignInAgain = dynamic(() => import('./SignInAgain'), { ssr: false })
const BEHIND = 'data-behind-sign-in'

export function SignedOut({ mail }: { mail: string | null }) {
  const [host, setHost] = useState<HTMLElement | null>(null)

  useLayoutEffect(() => {
    const layer = document.createElement('div')
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const behind = [...document.body.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.tagName !== 'SCRIPT').map((el) => ({ el, inert: el.inert }))
    for (const { el } of behind) { el.inert = true; el.setAttribute(BEHIND, '') }
    document.body.append(layer)
    setHost(layer)
    // The keys of the page behind (search, "go to", Esc of an open window) belong to nobody now. The layer's own keys stay in it.
    const outside = (event: KeyboardEvent) => {
      const at = event.target instanceof Element ? event.target : null
      if (!at || at === document.body || at === document.documentElement || at.closest(`[${BEHIND}]`) || ((event.ctrlKey || event.metaKey) && !/^[acvxz]$/i.test(event.key))) event.stopImmediatePropagation()
    }
    const own = (event: KeyboardEvent) => event.stopPropagation()
    window.addEventListener('keydown', outside, true)
    layer.addEventListener('keydown', own)
    return () => {
      window.removeEventListener('keydown', outside, true)
      layer.removeEventListener('keydown', own)
      for (const { el, inert } of behind) { el.inert = inert; el.removeAttribute(BEHIND) }
      layer.remove()
      // The hand is where it was.
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [])

  return host && createPortal(
    <div className={s.layer}>
      <style>{`[${BEHIND}], [${BEHIND}] * { visibility: hidden !important; }`}</style>
      <Fallback words={<ElseWhere />}><SignInAgain mail={mail} /></Fallback>
    </div>, host)
}

/** The sign-in could not be read: the simplest way in, without anything that must be loaded. */
function ElseWhere() {
  useEffect(() => { document.getElementById('signed-out')?.focus() }, [])
  return (
    <div className={s.plain}>
      <h1 id="signed-out" tabIndex={-1}>You were signed out</h1>
      <p>Sign in to go on where you were. The sign-in opens in a new tab; then come back to this one.</p>
      <Button asChild variant="primary" size="lg" touch><a href="/login?next=%2Fprofiles" target="_blank" rel="noopener"><LogIn size={16} aria-hidden /> Sign in</a></Button>
    </div>
  )
}

class Fallback extends Component<{ words: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.words : this.props.children }
}
