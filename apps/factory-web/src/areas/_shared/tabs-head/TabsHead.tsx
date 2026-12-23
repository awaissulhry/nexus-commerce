'use client'

import { useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { DetailHeader } from '@nexus/ui/patterns'
import { useBandSlot } from '../../../shell/office/band-slot'

/**
 * The heading of a page that is one tab of several (Stock, Buying): the name of the whole, in the shell's own row, so the heading and the tabs
 * say the same thing on each of them. The menu keeps its rows and their words. Where the shell draws no row, the tabs alone name the page.
 */
export function TabsHead({ title }: { readonly title: string }) {
  const slot = useBandSlot()
  useLayoutEffect(() => slot.claim(), [slot.claim])
  return slot.element ? createPortal(<DetailHeader dense title={title} status={slot.status} />, slot.element) : null
}
