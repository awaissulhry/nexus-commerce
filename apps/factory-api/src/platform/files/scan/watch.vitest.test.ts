import { afterEach, describe, expect, it } from 'vitest'
import { fakeScanner } from './fake'
import type { VirusScanner } from './port'
import { scannerForUpload, scanningOn, useScanner } from './service'
import { LIST_DAYS, PATIENCE_MS, proveScanner, scannerState, scannerTrusted, scannerWorks, watchScanner, type ScannerWatch } from './watch'
import { outsideDoorShut, outsideScanner, outsideUploadsWords, type SettingsReader } from '../multipart/outside'

/** The doors for files from outside follow the scanner by themselves; what our own people send never stands still because of it. */

const said: string[] = []
const log = { info: (_: object, message: string) => void said.push(message), warn: (_: object, message: string) => void said.push(message) }
let watch: ScannerWatch | undefined
afterEach(() => {
  watch?.stop()
  watch = undefined
  useScanner(undefined)
  said.length = 0
})

const START = 1_000_000
/** Of a tenant whose Owner allowed files from outside: only the scanner decides here. */
const words = () => outsideUploadsWords({ securitySettings: { findFirst: async () => ({ outsideFiles: true }) } } as unknown as SettingsReader, 'own-server')
const OURS = { createdById: 'a-person', floorSiteId: null }
const TABLET = { createdById: null, floorSiteId: 'a-site' }
const OUTSIDE = { createdById: null, floorSiteId: null }

/** A scanner that is there under the name of the real one, watched by a clock of our own. */
function real() {
  const fake = fakeScanner()
  const scanner: VirusScanner = { kind: 'clamav', scan: (bytes) => fake.scan(bytes) }
  const clock = { now: Date.now() - START }
  useScanner(scanner)
  watch = watchScanner({ scanner, log, now: () => clock.now, everyMs: 3_600_000 })
  return { fake, scanner, clock, look: () => watch!.look() }
}

describe('the watch over the virus scanner', () => {
  it('before its first answer nothing from outside may come; our own people work as on a machine without one', async () => {
    const { fake, look } = real()
    fake.down()
    await look()
    expect(await words()).toContain('the virus scanner is not running here yet')
    expect(scanningOn()).toBe(false)
    expect([scannerForUpload(OURS), scannerForUpload(TABLET)]).toEqual([null, null])
    expect(scannerForUpload(OUTSIDE)?.kind).toBe('clamav')
    expect(said).toEqual([])
  })

  it('it opens the doors when it finds the test virus, and scans what everybody sends', async () => {
    const { look } = real()
    await look()
    expect(await words()).toBeNull()
    expect(scanningOn()).toBe(true)
    expect([OURS, TABLET, OUTSIDE].map((file) => scannerForUpload(file)?.kind)).toEqual(['clamav', 'clamav', 'clamav'])
    await look()
    expect(said).toEqual(['the virus scanner works: files from outside may come'])
  })

  it('it dies: at once our own files go in unscanned and those from outside wait; after half an hour the doors shut, and they open again by themselves', async () => {
    const { fake, clock, look } = real()
    clock.now = Date.now()
    await look()
    fake.down()
    await look()
    expect([scannerWorks(), scannerTrusted(clock.now + PATIENCE_MS - 1), scannerTrusted(clock.now + PATIENCE_MS)]).toEqual([false, true, false])
    expect(await words()).toBeNull()
    expect([scannerForUpload(OURS), scannerForUpload(OUTSIDE)?.kind]).toEqual([null, 'clamav'])
    clock.now += PATIENCE_MS
    await look()
    await look()
    fake.up()
    await look()
    expect(scannerWorks()).toBe(true)
    expect(said).toEqual([
      'the virus scanner works: files from outside may come',
      'the virus scanner does not answer: files from outside wait, held',
      'the virus scanner has been silent for half an hour: files from outside cannot be added until it works',
      'the virus scanner works: files from outside may come',
    ])
  })

  it('its list of viruses is too old, or it names none: what we send is scanned with it, and the doors from outside are shut until it has a new one', async () => {
    const now = Date.now()
    const list = { madeAt: new Date(now - LIST_DAYS * 86_400_000 - 1) as Date | null }
    const fake = fakeScanner()
    const scanner: VirusScanner = { kind: 'clamav', scan: (bytes) => fake.scan(bytes), listMadeAt: async () => list.madeAt }
    useScanner(scanner)
    watch = watchScanner({ scanner, log, now: () => now, everyMs: 3_600_000 })
    await watch.look()
    expect([scannerWorks(), scannerState(now), scannerForUpload(OURS)?.kind, outsideScanner()]).toEqual([true, 'OLD', 'clamav', 'OLD'])
    expect(await words()).toContain('the list of viruses of the scanner is old')
    list.madeAt = null
    await watch.look()
    expect(scannerState(now)).toBe('OLD')
    // A minute of room: the words read the real clock.
    list.madeAt = new Date(now - LIST_DAYS * 86_400_000 + 60_000)
    await watch.look()
    expect([scannerState(now), await words()]).toEqual(['WORKS', null])
    expect(said).toEqual(['the list of viruses is old: files from outside cannot be added until the scanner has a new one', 'the virus scanner works: files from outside may come'])
  })

  it('one that answers without its signatures does not work: the test virus passes it', async () => {
    const blind: VirusScanner = { kind: 'clamav', scan: async () => ({ verdict: 'CLEAN', engine: 'e' }) }
    await expect(proveScanner(blind)).rejects.toThrow('does not find the test virus')
    const nervous: VirusScanner = { kind: 'clamav', scan: async () => ({ verdict: 'INFECTED', engine: 'e', finding: 'all' }) }
    await expect(proveScanner(nervous)).rejects.toThrow('does not pass plain letters')
    useScanner(blind)
    watch = watchScanner({ scanner: blind, log, everyMs: 3_600_000 })
    await watch.look()
    expect(await words()).not.toBeNull()
  })

  it('two questions at the same moment are one', async () => {
    const { fake, look } = real()
    await Promise.all([look(), look(), look()])
    expect(fake.scans).toBe(2)
  })

  it('a process that does not watch takes a scanner that is set as one that works, and none as none', () => {
    useScanner(fakeScanner())
    expect([scannerWorks(), scannerTrusted(), scanningOn()]).toEqual([true, true, true])
    useScanner(null)
    expect([scanningOn(), scannerForUpload(OUTSIDE)]).toEqual([false, null])
    expect(outsideDoorShut('own-server', null, true)).toBe('SCANNER')
  })
})
