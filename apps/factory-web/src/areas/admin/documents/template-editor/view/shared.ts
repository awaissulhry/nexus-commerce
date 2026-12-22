'use client'

import { isMessageLanguage } from '@nexus/factory-domain/templates/message-languages'
import type { Said } from '../model'
import { useTplWords } from './words'

/** What the mail editor and the mail lists draw with: the editor's read, its confirm and its notice, the words of a language. */
export type EditorRead<T> = { status: 'loading' } | { status: 'failed'; problem: string } | { status: 'ready'; template: T; mayManage: boolean }
export type EditorConfirm = 'publish' | 'retire' | 'delete' | null
export interface EditorNotice extends Said {
  tone: 'success' | 'info' | 'warning' | 'danger'
}

export const TEMPLATE_NAMESPACES = ['admin', 'records', 'admin-templates'] as const
export const MAIL_LIST_NAMESPACES = ['admin', 'records', 'admin-documents', 'admin-templates'] as const

/** "Italiano": a language in words. */
export function useKindWords() {
  const t = useTplWords()
  // th-backend-g step 3 (B-TH-098): each of the five message languages by its own name; another code as written (upper case).
  return { language: (language: string) => (isMessageLanguage(language) ? t(`tpl.language.${language}`) : language.toUpperCase()) }
}
