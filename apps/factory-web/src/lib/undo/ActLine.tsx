'use client'

import { Children, useEffect, useRef, type ReactNode } from 'react'
import { Banner } from '@nexus/ui/components'
import { scrollWay } from '../less-motion/scroll-way'
import { useSaidAtFoot } from './said-at-foot'

export interface ActLineProps {
  readonly tone: 'info' | 'success' | 'warning' | 'danger' | 'neutral'
  readonly title: string
  /** Takes the word away once it was said at the foot. Left out where the word is one to open or to take back (a link, an Undo): it stays a line. */
  readonly onSaid?: (() => void) | undefined
  readonly action?: ReactNode
  /** The design system's own × on the line. */
  readonly onDismiss?: (() => void) | undefined
  readonly children?: ReactNode
}

/**
 * What an act did, in the place of the page's own banner. Done well, it is said at the foot (./said-at-foot): nothing moves, and a person who has
 * scrolled reads it. What did not go, and what is to open, stays a line at the top of the page; when that is out of sight, the page goes there.
 */
export function ActLine({ tone, title, onSaid, action, onDismiss, children }: ActLineProps) {
  const foot = tone === 'success' && Children.toArray(children).length === 0 && onSaid !== undefined
  useSaidAtFoot(foot ? title : null, onSaid)
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (foot || !line.current) return
    const { top, bottom } = line.current.getBoundingClientRect()
    if (top < 0 || bottom > window.innerHeight) line.current.scrollIntoView({ block: 'center', behavior: scrollWay() })
  }, [foot, title])
  if (foot) return null
  return (
    <div ref={line}>
      <Banner tone={tone} title={title} action={action} {...(onDismiss ? { onDismiss } : {})}>
        {children}
      </Banner>
    </div>
  )
}
