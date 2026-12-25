'use client'

/** Each maker is a page of its own size: only the one that is opened is loaded. */
import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'
import type { MakerPath } from './titles'

const PAGES: Readonly<Record<MakerPath, ComponentType>> = {
  quick: dynamic(() => import('./quick/QuickMaker').then((m) => m.QuickMaker)),
  guided: dynamic(() => import('./guided/GuidedMaker').then((m) => m.GuidedMaker)),
  single: dynamic(() => import('./single/SingleMaker').then((m) => m.SingleMaker)),
}
export function MakerAt({ maker }: { maker: MakerPath }) { const Maker = PAGES[maker]; return <Maker /> }
