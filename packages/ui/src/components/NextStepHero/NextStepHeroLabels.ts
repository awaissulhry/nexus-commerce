/** `NextStepHero`'s words. English by default; a host passes the words it translates. */
export interface NextStepHeroLabels {
  /** The region's name for a screen reader. */
  region: string
  /** While the record is read. */
  reading: string
}

export const NEXT_STEP_HERO_LABELS: NextStepHeroLabels = {
  region: 'Next step',
  reading: 'Reading…',
}
