'use client'

/** Each maker is a page of its own size: only the one that is opened is loaded. */
import dynamic from 'next/dynamic'
import type { ComponentType } from 'react'
import type { MakerPath } from './titles'

const PAGES: Readonly<Record<MakerPath, ComponentType>> = {
  simple: dynamic(() => import('./simple/SimpleMaker').then((m) => m.SimpleMaker)),
  'super-wizard': dynamic(() => import('./super-wizard/SuperWizard').then((m) => m.SuperWizard)),
  quick: dynamic(() => import('./quick/QuickMaker').then((m) => m.QuickMaker)),
  guided: dynamic(() => import('./guided/GuidedMaker').then((m) => m.GuidedMaker)),
  single: dynamic(() => import('./single/SingleMaker').then((m) => m.SingleMaker)),
  replicate: dynamic(() => import('./copy/CopyMaker').then((m) => m.CopyMaker)),
  'sponsored-brands': dynamic(() => import('./brands/BrandMaker').then((m) => m.BrandsMaker)),
  'sponsored-display': dynamic(() => import('./brands/BrandMaker').then((m) => m.DisplayMaker)),
  'ebay-general': dynamic(() => import('./ebay/EbayMaker').then((m) => m.GeneralMaker)),
  'ebay-priority': dynamic(() => import('./ebay/EbayMaker').then((m) => m.PriorityMaker)),
  'ebay-smart': dynamic(() => import('./ebay/EbayMaker').then((m) => m.SmartMaker)),
  'ebay-offsite': dynamic(() => import('./ebay/Offsite').then((m) => m.Offsite)),
}
export function MakerAt({ maker }: { maker: MakerPath }) { const Maker = PAGES[maker]; return <Maker /> }
