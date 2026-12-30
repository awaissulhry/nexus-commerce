'use client'

import { createElement } from 'react'
import { laterPart } from '../../../../../lib/ahead/later-part'
import { laterWindows } from '../../../../../lib/ahead/later-windows'
import { PartComes } from '../../../../../lib/ahead/PartComes'
import type { RecordTab } from '../../model'
import { closeAsked, windowAsked } from './order-parts-asked'

/**
 * The parts of the order's page that nobody sees when it opens: its tabs but the Overview, and all its windows. Their programs were a quarter of the page's.
 * They come when the page stands and is quiet (`bringOrderParts`); the tab of the address at once (`bringTab`). In the tests every part is there from the
 * start (order-parts.direct.ts, vitest.config.ts).
 */
const comes = () => createElement(PartComes)
const changes = laterPart(() => import('../changes/view/ChangesTab').then((module) => module.ChangesTab), comes)
const files = laterPart(() => import('./FilesTab').then((module) => module.FilesTab), comes)
const lines = laterPart(() => import('./LinesTab').then((module) => module.LinesTab), comes)
const money = laterPart(() => import('../money/view/MoneyTab').then((module) => module.MoneyTab), comes)
const production = laterPart(() => import('./ProductionTab').then((module) => module.ProductionTab), comes)
const shipments = laterPart(() => import('./ShipmentsTab').then((module) => module.ShipmentsTab), comes)
const windows = laterWindows(() => import('./OrderWindows').then((module) => module.OrderWindows), windowAsked, closeAsked)

export const ChangesTab = changes.Part
export const FilesTab = files.Part
export const LinesTab = lines.Part
export const MoneyTab = money.Part
export const ProductionTab = production.Part
export const ShipmentsTab = shipments.Part
export const OrderWindows = windows.Part

const TABS: Readonly<Partial<Record<RecordTab, { readonly bring: () => Promise<unknown> }>>> = { changes, files, lines, money, production, shipments }
export const bringTab = async (tab: RecordTab): Promise<void> => void (await TABS[tab]?.bring())
export const bringOrderParts = (): Promise<unknown> => Promise.all([...Object.values(TABS), windows].map((part) => part.bring()))
