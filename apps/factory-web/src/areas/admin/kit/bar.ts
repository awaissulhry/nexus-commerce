import { businessDate } from '@nexus/factory-domain/core/time'
import { readTerm, rowTest, type ListFilterSpec, type RowValues } from '@nexus/factory-domain/views/filters/spec'

/** N33 — the filter bar of an admin list its page reads whole: the rows are tested here, never asked again. */
export const barTest = <const Spec extends ListFilterSpec, Row>(spec: Spec, term: string | undefined, values: RowValues<Spec, Row>, now: Date = new Date()): ((row: Row) => boolean) =>
  rowTest<Spec, Row>(spec, readTerm(spec, term ?? '', () => true).asks, values, businessDate(now))

/** The business day of an instant, for a day field; null: never. */
export const barDay = (instant: string | null | undefined): string | null => (instant ? businessDate(new Date(instant)) : null)
