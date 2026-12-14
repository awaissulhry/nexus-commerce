/** `CountMeter`'s words (Outbound visual pass D4). English by default; a host passes the words it translates. */
export interface CountMeterLabels {
  /** After the count: "of 5" (the words "3 of 5"; the small line of a ring of size lg). */
  of: (max: number) => string
  /** Over max: "1 too many". */
  over: (by: number) => string
  /** Wrong units: "1 wrong". */
  wrong: (n: number) => string
}

export const COUNT_METER_LABELS: CountMeterLabels = {
  of: (max) => `of ${max}`,
  over: (by) => `${by} too many`,
  wrong: (n) => `${n} wrong`,
}
