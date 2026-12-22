/**
 * The parts of the app not every factory uses. A part that is off only is not shown: its pages open by their address, no record is deleted,
 * no right changes and what runs by itself goes on. Every other part of the app is always there.
 */
export const PARTS = [
  /** Production lines ("chains"): who works where today, the plan of each line. */
  'chains',
  /** Cut orders, lays and the cut plan. */
  'cuttingRoom',
  /** Work given to other workshops. */
  'outsideWork',
  /** Pay for each piece. */
  'piecePay',
  /** Clock, shifts and skills of the workers. */
  'clock',
  /** The papers of the Italian work law: risks, protection, doctor, chemicals, the file for the pay office. */
  'workPapers',
  /** The files for the bookkeeper. */
  'bookkeeper',
  /** Corrective actions, inspection plans, work instructions, formal changes, technical files, green claims. */
  'fullQuality',
  /** Dates promised from the plan, demand and the plan of the season. */
  'planAhead',
  /** Files of riders: their measurements and fittings. */
  'riders',
  /** Lists to give material out, and moves between two sites. */
  'giveOut',
  /** Samples and projects. */
  'samples',
] as const
export type Part = (typeof PARTS)[number]

export const isPart = (value: unknown): value is Part => (PARTS as readonly unknown[]).includes(value)

/** On: what somebody chose; while nobody chose, exactly when the company has records of it (so nobody loses a page they use). */
export const isPartOn = (chosen: boolean | null | undefined, inUse: boolean): boolean => chosen ?? inUse
