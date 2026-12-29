'use client'

import { Children, useEffect, useRef, type ReactNode } from 'react'
import { Banner } from '@nexus/ui/components'
import { scrollWay } from '../less-motion/scroll-way'
import { useSaidAtFoot } from './said-at-foot'

export interface ActLineProps {
  readonly tone: 'info' | 'success' | 'warning' | 'danger' | 'neutral'
  readonly title: string
  /** The notice as the page keeps it (never one made while drawing): the same words said again after another press are a new one, and come into sight again. */
  readonly said?: object | null | undefined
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
export function ActLine({ tone, title, said, onSaid, action, onDismiss, children }: ActLineProps) {
  const foot = tone === 'success' && Children.toArray(children).length === 0 && onSaid !== undefined
  useSaidAtFoot(foot ? title : null, onSaid)
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // 'nearest' moves nothing when the line is in sight; the page keeps the room of its bars.
    if (!foot) line.current?.scrollIntoView({ block: 'nearest', behavior: scrollWay() })
  }, [foot, title, said])
  if (foot) return null
  return (
    <div ref={line} data-stays="">
      <Banner tone={tone} title={title} action={action} {...(onDismiss ? { onDismiss } : {})}>
        {children}
      </Banner>
    </div>
  )
}
