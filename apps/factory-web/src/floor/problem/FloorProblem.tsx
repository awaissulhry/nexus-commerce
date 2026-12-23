'use client'

import { useSyncExternalStore } from 'react'
import { emergencyLink } from '@nexus/factory-domain/safety/incidents/emergency'
import en from '../../../messages/en/floor-problem.json'
import it from '../../../messages/it/floor-problem.json'
import ur from '../../../messages/ur/floor-problem.json'
import { dirOf, type FloorLocale } from '../../lib/i18n/locales'
import { keptSiteNumber } from '../frame/site-number'
import { AGAIN_SOON_MS, languageHere } from './here'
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

export function FloorProblem({ kind, onRetry }: { readonly kind: 'broken' | 'nowhere'; readonly onRetry?: () => void }) {
  const locale = useSyncExternalStore<FloorLocale>(never, languageHere, () => 'en')
  const number = useSyncExternalStore(never, () => keptSiteNumber(null), () => null)
  const words = WORDS[locale]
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
        <h1>{kind === 'broken' ? words.broken : words.nowhere}</h1>
        {kind === 'broken' ? <p>{words.saved}</p> : null}
        <a className="fw-broke-on" href="/floor">
          {words.goOn}
        </a>
        {kind === 'broken' ? (
          <button type="button" className="fw-broke-again" onClick={again}>
            {words.again}
          </button>
        ) : null}
        <p className="fw-broke-hurt">
          <strong>{words.hurt}</strong> {number === null ? words.ambulance : words.call.replace('{number}', number)}
        </p>
        {number === null ? null : (
          <a className="fw-broke-call" href={emergencyLink(number)} aria-label={`${words.hurt} ${words.call.replace('{number}', number)}`}>
            <bdi dir="ltr">{number}</bdi>
          </a>
        )}
      </main>
    </div>
  )
}
