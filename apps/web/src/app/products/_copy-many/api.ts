/** The door of "Copy to other markets" for many products. The studio's window for one product goes through the same one. */
import { pressOnce } from '../[id]/edit/_studio/copy-markets/pressOnce'
import { send } from '../_tabs/api'
import type { CopyAnswer, ManyPlan, ManyStart, Typed } from './model'

const DOOR = '/products-tabs/copy', one = (id: string) => `${DOOR}/${encodeURIComponent(id)}`
export const askStart = (ids: readonly string[]) => send<ManyStart>(`${DOOR}/many/plan`, { ids })
export const askPlan = (id: string, body: unknown) => send<ManyPlan>(`${one(id)}/plan`, body)
export interface WordAsk { key: string; label: string; value: string; spot: string; options: Array<{ value: string; label: string }> | null; max: number | null }
export const askWords = (id: string, items: WordAsk[]) => send<{ words: Typed }>(`${one(id)}/words`, { items })
export const copyOne = (id: string, writes: unknown, run: string) => pressOnce<CopyAnswer>(`${one(id)}/do`, { writes, run })
export const takeBack = (undo: readonly string[]) => pressOnce<{ back: number; kept: number }>(`${DOOR}/undo`, { undo })
