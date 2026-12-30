import { saidAlways, type Issue } from '../../core/errors'

/**
 * What a new floor PIN must be (plan A1 §3.10 "Floor"; PLT-058) — the rules alone, with no crypto, so the floor app runs the SAME rules
 * the API runs (fix round 21 Dec, FR-5 / R3 #13: the screen checked two of them and found the rest only after the PIN was typed twice).
 * pin.ts (storage, lockout; node:crypto) re-exports `pinProblems`, `PIN_LENGTH` and `PinContext` from here.
 *
 *   length    exactly 6 digits
 *   repeat    not one block over and over: 000000, 121212, 123123
 *   run       not a straight run up or down: 123456, 987654 (wrapping past 9 counts too: 890123)
 *   mirror    not the same both ways: 123321
 *   common    not a well-known PIN the rules above do not already catch
 *   employee  not the worker's own employee number (its digits, when it has 4 or more)
 */

export const PIN_LENGTH = 6

/** The rules, in the order they are checked: a PIN is named by the FIRST rule it breaks. */
export const PIN_RULES = ['length', 'repeat', 'run', 'mirror', 'common', 'employee'] as const
export type PinRule = (typeof PIN_RULES)[number]

/** Well-known six-digit PINs the rules below do not already catch (public top lists of leaked PINs). */
const COMMON = new Set(['112233', '159753', '147258', '258369', '159357', '147852', '789456', '123654', '102030', '201020', '696969', '010203', '100200', '111222', '998877', '778899', '445566', '332211'])

const DIGITS = /^\d+$/

export interface PinContext {
  /** The worker's employee number: a PIN equal to it is refused. */
  readonly employeeCode?: string | null | undefined
}

/** A straight run with one step: 123456, 345678, 987654, 890123 (wrapping past 9 counts too). */
function isRun(pin: string): boolean {
  const steps = new Set<number>()
  for (let index = 1; index < pin.length; index++) steps.add((Number(pin[index]) - Number(pin[index - 1]) + 10) % 10)
  return steps.size === 1 && (steps.has(1) || steps.has(9))
}

/** The same block over and over: 111111, 121212, 123123. */
function isRepeat(pin: string): boolean {
  for (const size of [1, 2, 3]) {
    const block = pin.slice(0, size)
    if (block.repeat(pin.length / size) === pin) return true
  }
  return false
}

/** The employee number's digits (4 or more) equal to the PIN, or ending in it, or the PIN ending in them. */
function isEmployeeCode(pin: string, employeeCode: string | null | undefined): boolean {
  const digits = employeeCode?.replace(/\D/g, '') ?? ''
  return digits.length >= 4 && (pin === digits || digits.endsWith(pin) || pin.endsWith(digits))
}

/** The first rule a new PIN breaks, or null: it is accepted. */
export function pinRuleBroken(pin: unknown, context: PinContext = {}): PinRule | null {
  if (typeof pin !== 'string' || pin.length !== PIN_LENGTH || !DIGITS.test(pin)) return 'length'
  if (isRepeat(pin)) return 'repeat'
  if (isRun(pin)) return 'run'
  if (pin === [...pin].reverse().join('')) return 'mirror'
  if (COMMON.has(pin)) return 'common'
  if (isEmployeeCode(pin, context.employeeCode)) return 'employee'
  return null
}

/** The API's words for each rule (the floor app says its own, in the floor's language). */
const RULE_WORDS: Readonly<Record<PinRule, string>> = {
  length: saidAlways(`Enter exactly ${PIN_LENGTH} digits.`, `Scrivi esattamente ${PIN_LENGTH} cifre.`),
  repeat: saidAlways('Do not repeat the same digits; choose another PIN.', 'Non ripetere le stesse cifre: scegli un altro PIN.'),
  run: saidAlways('Do not use digits in a row (like 123456); choose another PIN.', 'Non usare cifre in fila (come 123456): scegli un altro PIN.'),
  mirror: saidAlways('Do not use a PIN that reads the same both ways; choose another.', 'Non usare un PIN uguale letto al contrario: scegline un altro.'),
  common: saidAlways('This PIN is too common; choose another.', 'Questo PIN è troppo comune: scegline un altro.'),
  employee: saidAlways('Do not use your employee number as your PIN.', 'Non usare il tuo numero di matricola come PIN.'),
}

/** What is wrong with a new PIN, as issues at `pin` (empty: it is accepted). The message is for the person. */
export function pinProblems(pin: unknown, context: PinContext = {}): Issue[] {
  const rule = pinRuleBroken(pin, context)
  return rule ? [{ path: 'pin', message: RULE_WORDS[rule] }] : []
}
