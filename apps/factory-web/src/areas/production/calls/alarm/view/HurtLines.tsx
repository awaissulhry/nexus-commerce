'use client'

import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Ambulance, Check, Eye, Footprints, Undo2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { holdBack, OVER_AFTER_MS, STILL_MS } from '../hold-back'
import '../hurt-screen.css'

export interface HurtLine {
  /** Another ring, place or name is another line: what was begun on the one before is not done (../model.ts callKeyOf). */
  readonly key: string
  readonly id: string
  readonly version: number
  readonly place: string | null
  readonly who: string | null
  readonly waited: { readonly key: string; readonly params: Readonly<Record<string, number>> }
  /** Its own window. */
  readonly href: string
  readonly nobodyThere: boolean
  /** No sign of life for long. */
  readonly old: boolean
  /** It rings nowhere any more (../model.ts isForgotten): only then it can be ended here. */
  readonly forgotten: boolean
  readonly busy: boolean
  readonly failed: boolean
}

export interface HurtLinesActions {
  readonly onCome: (id: string) => void
  readonly onOpen: (id: string) => void
  /** Ten seconds after the press, when nobody took it back. `version`: of the call as it stood at the press. */
  readonly onOver: (id: string, version: number) => void
  /** The list of all calls. */
  readonly onAll: () => void
}

/** More than so many would hide the page of a phone: the others are counted, with the way to all of them. */
export const MOST_LINES = 2

/**
 * The calls this person put aside, on every page while they are open: who, where, how long, and two buttons for what comes next; the place opens the call.
 * A line has no way to be closed.
 */
export function HurtLinesView({ lines, callsHref, actions }: { lines: readonly HurtLine[]; callsHref: string; actions: HurtLinesActions }) {
  const t = useT('office-hurt-alarm')
  // The press that put the page away, or the second tap of it, answers nothing here.
  const stand = useRef({ what: '', since: 0 })
  const what = lines.map((line) => line.key).join(' ')
  if (stand.current.what !== what) stand.current = { what, since: Date.now() }
  const meant = (act: () => void) => () => (Date.now() - stand.current.since >= STILL_MS ? act() : undefined)
  if (lines.length === 0) return null
  const hidden = lines.slice(MOST_LINES)
  const isNew = hidden.some((line) => !line.old)
  return (
    <section className="fw-hurt-lines" aria-label={t('title')}>
      <ul>
        {lines.slice(0, MOST_LINES).map((line) => (
          <Line key={line.key} line={line} meant={meant} actions={actions} />
        ))}
      </ul>
      {hidden.length > 0 ? (
        <a className={isNew ? 'fw-hurt-lines-more fw-hurt-lines-new' : 'fw-hurt-lines-more'} href={callsHref} onClick={here(meant(actions.onAll))}>
          {t(isNew ? 'line.moreNew' : 'line.more', { count: hidden.length })}
        </a>
      ) : null}
    </section>
  )
}

/** A press on a link goes our way; with a key held the browser opens a tab of its own. */
const here = (act: () => void) => (event: MouseEvent) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return
  event.preventDefault()
  act()
}

function Line({ line, meant, actions }: { line: HurtLine; meant: (act: () => void) => () => void; actions: HurtLinesActions }) {
  const t = useT('office-hurt-alarm')
  /** The version at the press "It is over"; null: not pressed, or taken back. */
  const [ends, setEnds] = useState<number | null>(null)
  const over = useRef(actions.onOver)
  over.current = actions.onOver
  // The line goes (another ring, somebody came, another page of the browser): so does what was only begun here.
  useEffect(
    () =>
      ends === null
        ? undefined
        : holdBack(() => {
            setEnds(null)
            over.current(line.id, ends)
          }, OVER_AFTER_MS),
    [ends, line.id],
  )
  const held = line.busy ? t('busy') : null
  const where = line.place === null ? t('unknown') : `${t('where', { place: line.place })}.`
  const open = meant(() => actions.onOpen(line.id))
  const mayCome = !line.nobodyThere
  return (
    <li>
      <Ambulance size={18} aria-hidden />
      <span className="fw-hurt-lines-said">
        <strong>{t('title')}.</strong>{' '}
        <a href={line.href} onClick={here(open)}>
          {where}
        </a>{' '}
        {line.who ? <span>{t('who', { name: line.who })} </span> : null}
        <span>{line.nobodyThere ? t('sinceThere') : t('since', { time: t(line.waited.key, line.waited.params) })}</span>
        {ends !== null ? <strong role="status"> {t('line.ends')}</strong> : null}
        {line.failed ? <strong role="alert"> {t('failed')}</strong> : null}
      </span>
      <span className="fw-hurt-lines-acts">
        {ends !== null ? (
          <Button size="sm" variant="secondary" onClick={() => setEnds(null)}>
            <Undo2 size={14} aria-hidden /> {t('line.undo')}
          </Button>
        ) : (
          <>
            {mayCome ? (
              <Button size="sm" variant="secondary" heldReason={held} onClick={meant(() => actions.onCome(line.id))}>
                <Footprints size={14} aria-hidden /> {t('come')}
              </Button>
            ) : null}
            {line.forgotten ? (
              <Button size="sm" variant="secondary" heldReason={held} onClick={meant(() => setEnds(line.version))}>
                <Check size={14} aria-hidden /> {t('line.over')}
              </Button>
            ) : null}
            {mayCome && line.forgotten ? null : (
              <Button size="sm" variant="secondary" onClick={open}>
                <Eye size={14} aria-hidden /> {t('open')}
              </Button>
            )}
          </>
        )}
      </span>
    </li>
  )
}
