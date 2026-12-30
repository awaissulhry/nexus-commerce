'use client'

import { createElement } from 'react'
import { laterPart } from '../../../lib/ahead/later-part'
import { bringOfficeThread } from '../record-thread/office-thread.later'
import { PanelComes } from './PanelComes'

/** The open chat panel, its program for later; as wide as the panel from the first moment, so the page beside it does not jump. In the tests at once (office-panel.direct.ts). */
const panel = laterPart(() => import('./OfficePanel').then((module) => module.OfficePanel), ({ state }) => createElement(PanelComes, { core: state.core, id: state.panelId }))

export const OfficePanel = panel.Part
export const bringOfficePanel = (): Promise<unknown> => Promise.all([panel.bring(), bringOfficeThread()])
