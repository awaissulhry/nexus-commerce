'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { COMMON_EMERGENCY_NUMBER, emergencyLink } from '@nexus/factory-domain/safety/incidents/emergency'
import en from '../../../messages/en/floor-problem.json'
import it from '../../../messages/it/floor-problem.json'
import ur from '../../../messages/ur/floor-problem.json'
import { dirOf, type FloorLocale } from '../../lib/i18n/locales'
import { AGAIN_SOON_MS, answersNow, languageHere, HOLDS_MS, holdsNow, loadAnew, numberNow } from './here'
import './problem.css'

/**
 * What a device of the floor shows when a page broke, or an address leads nowhere. Somebody may be hurt beside it, so it holds what the head of
 * every other page holds: the red Help, and the number of this site to call.
 *
 * It needs nothing that may be the broken thing: no provider, no answer of a server, no words that come later (they stand in this file's own
 * lists), no part of the design system. Its ways on are plain addresses: they load the floor anew, and what waits on the device is still there.
 */

const WORDS: Readonly<Record<FloorLocale, typeof en>> = { en, it, ur }
const never = () => () => {}
let triedAt = 0
const LOOK_EVERY_MS = 3_000

/** `away`: the page's code did not come. It says so, and comes back by itself when the server answers (./here.ts codeMissing). */
export function FloorProblem({ kind: asked, onRetry }: { readonly kind: 'broken' | 'nowhere' | 'away'; readonly onRetry?: () => void }) {
  // It was loaded anew a moment ago and stands here again: that is no matter of the network.
  const [helpless, setHelpless] = useState(false)
  const kind = asked === 'away' && helpless ? 'broken' : asked
  useEffect(() => {
    if (kind !== 'away') return
    let here = true
    const since = Date.now()
    const look = () => void answersNow().then((answers) => (here && answers && !(holdsNow() && Date.now() - since < HOLDS_MS) && !loadAnew(Date.now()) ? setHelpless(true) : undefined))
    look()
    const timer = window.setInterval(look, LOOK_EVERY_MS)
    return () => {
      here = false
      window.clearInterval(timer)
    }
  }, [kind])
  const locale = useSyncExternalStore<FloorLocale>(never, languageHere, () => 'en')
  const number = useSyncExternalStore(never, numberNow, () => COMMON_EMERGENCY_NUMBER)
  const words = WORDS[locale]
  const call = words.call.replace('{number}', number)
  const again = () => {
    const soon = Date.now() - triedAt < AGAIN_SOON_MS
    triedAt = Date.now()
    if (soon || !onRetry) window.location.reload()
    else onRetry()
  }
  return (
    <div className="fw-broke" lang={locale} dir={dirOf(locale)}>
      <header className="fw-broke-head">
        <a className="fw-broke-help" href="/floor/help">
          <span aria-hidden="true">!</span> {words.help}
        </a>
      </header>
      <main id="main-content" className="fw-broke-main">
        <h1>{kind === 'broken' ? words.broken : kind === 'away' ? words.away : words.nowhere}</h1>
        {kind === 'nowhere' ? null : <p>{kind === 'away' ? words.awayBack : words.saved}</p>}
        <a className="fw-broke-on" href="/floor">
          {words.goOn}
        </a>
        {kind !== 'nowhere' ? (
          <button type="button" className="fw-broke-again" onClick={again}>
            {words.again}
          </button>
        ) : null}
        <p className="fw-broke-hurt">
          <strong>{words.hurt}</strong> {call}
        </p>
        <a className="fw-broke-call" href={emergencyLink(number)} aria-label={`${words.hurt} ${call}`}>
          <bdi dir="ltr">{number}</bdi>
        </a>
      </main>
    </div>
  )
}
