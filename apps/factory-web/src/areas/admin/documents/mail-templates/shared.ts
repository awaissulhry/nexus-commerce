import { z } from 'zod'
import { TEMPLATE_LANGUAGES } from '@nexus/factory-domain/templates/language'
import type { Said } from '../template-editor/model'

/** What the lists of the page's Mails part share: a version's state, the people and versions the API names, what a list reads and says. */
export const TEMPLATE_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'] as const
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number]
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number]

export const personSchema = z.object({ id: z.string(), name: z.string() })
export const slotVersionSchema = z.object({ id: z.string(), revision: z.number(), at: z.string() })

export interface CompanyChoice {
  id: string
  name: string
}

export type ListRead<T> = { status: 'loading' } | { status: 'failed'; problem: string } | { status: 'ready'; answer: T }

export interface ListNotice extends Said {
  tone: 'success' | 'info' | 'warning' | 'danger'
  /** After a bulk run: each refused row (its id: the view names it) and why, in words. */
  refused?: ReadonlyArray<{ id: string; said: Said }>
}
