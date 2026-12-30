'use client'

import { createElement } from 'react'
import { laterPart } from '../../../lib/ahead/later-part'
import { PartComes } from '../../../lib/ahead/PartComes'

/** The office's conversation of a record (OfficeThread.tsx), its program for later: it is drawn when a chat is open. In the tests at once (office-thread.direct.ts). */
const thread = laterPart(() => import('./OfficeThread').then((module) => module.OfficeRecordThread), () => createElement(PartComes))

export const OfficeRecordThread = thread.Part
export const bringOfficeThread = thread.bring
