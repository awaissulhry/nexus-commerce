/**
 * The blocks of a part as this browser keeps them. The design system puts a block that is missing in what was kept back at the end: it
 * may be a new one. So a block that a person took away came back with the next load. Here the ones taken away are kept by name.
 */
import { readSectionLayout, writeSectionLayout, type SectionLayoutValue, type SectionSpec } from '@/design-system/patterns/SectionLayout'

type Kept = SectionLayoutValue & { /** Taken away by the person. */ hidden?: string[] }
const hiddenIn = (key: string): string[] => { try { const h = (JSON.parse(localStorage.getItem(key) ?? 'null') as Kept | null)?.hidden; return Array.isArray(h) ? h : [] } catch { return [] } }
export function readBlocks(key: string, specs: readonly SectionSpec[]): SectionLayoutValue {
  const v = readSectionLayout(key, specs), hidden = new Set(hiddenIn(key).filter((id) => !specs.find((s) => s.id === id)?.locked))
  return hidden.size ? { ...v, order: v.order.filter((id) => !hidden.has(id)) } : v
}
export const writeBlocks = (key: string, v: SectionLayoutValue, specs: readonly SectionSpec[]): void => writeSectionLayout(key, { ...v, hidden: specs.filter((s) => !v.order.includes(s.id)).map((s) => s.id) } as Kept)
