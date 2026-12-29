import { expect } from '@playwright/test'
import { quiet, signIn, tablet, worker, type Tablet } from './_harness/floor'
import { gotoSettled, type Flow } from './_harness/flow'
import { defineStage } from './_harness/stages'
import { press } from './_harness/ui'
import { startsWith, words } from './_harness/words'

/**
 * SOMEBODY IS HURT, AND WHO SAID "I AM COMING" DOES NOT ARRIVE. One press on a worker's tablet calls; a team leader says that they come, a
 * second one says it later. Two minutes after the FIRST word nobody is there: whoever waits beside the person reads in red, on every page and
 * without a reload, that nobody came and which number to call; "somebody is on the way" is gone. Who arrives says so: the red goes. Who called
 * calls again: the two minutes start at that press for both, also for the one who said it long ago and never came. At the end the call is closed,
 * so that no later page of the floor carries it.
 *
 * First, on a screen as small as a phone's, with real taps: who taps "A piece is bad" twice calls only for the piece.
 *
 * The two minutes are the caller's own clock against the server's time, so only the caller's browser clock is moved on (Playwright's clock);
 * the server is asked at each point what is true. It runs after the stages of the floor or alone (`--stages floor-hurt`).
 */
const CALLS = words('floor-calls')
const HELP = words('floor-help')
const ACCIDENT = words('floor-incident')
const NUMBER = '112'
/** The two minutes a "I am coming" is believed, and a little more. */
const WAIT_MS = 120_000
const MORE_MS = 2_500
/** A card takes no press in the first moment after it appeared: a hand on its way to another button does not answer a call. */
const PAUSE_MS = 1_300

interface OwnCall {
  readonly id: string
  readonly status: string
  readonly comers: readonly { readonly at: string; readonly here: string | null }[]
}
/** A sentence with its blanks open: "{name} is coming, since {count} min." as any name and any count fill it. */
const like = (text: string): RegExp => new RegExp(text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[a-z]+\}/gi, '.+'))

export default defineStage({
  proves: 'a person is hurt, a helper says "I am coming" and does not arrive: two minutes after the first word the red line with the number stands on every page of who called, by itself; it goes when somebody is there, and comes again two minutes after "Call again"',
  async run(flow: Flow) {
    const caller = await tablet(flow, 'SEW')
    const first = await tablet(flow, 'QC')
    const second = await tablet(flow, 'PACK')
    await flow.step('set-up: a sewer, and two people who may answer a call, each at a tablet', async () => {
      await signIn(flow, caller, await worker(flow, 'sewer'))
      await signIn(flow, first, await worker(flow, 'bench'))
      await signIn(flow, second, await worker(flow, 'leader'))
    })
    const { page } = caller
    // Before the page of the call opens: from here on its clock can be moved on.
    await page.clock.install()
    const own = async (): Promise<OwnCall | null> => {
      const answer = await page.request.get('/api/production/calls/for-me')
      expect(answer.status(), 'the read of the own calls').toBe(200)
      return (((await answer.json()) as { own: OwnCall[] }).own[0] ?? null) as OwnCall | null
    }
    const red = page.getByText(CALLS('heard.nobodyCame', { number: NUMBER })).first()
    const pressHere = page.getByText(CALLS('comer.press'), { exact: true }).first()
    const onTheWay = page.getByText(like(ACCIDENT('emergency.helpOpen.ON_THE_WAY'))).first()
    const comes = page.getByText(like(CALLS('comer.coming'))).first()
    const isThere = page.getByText(like(CALLS('comer.here'))).first()
    /** The caller's clock goes on to `ms` after the server's time `from`; every timer that is due rings once. On a slow machine it is there already. */
    const clockTo = async (from: string, ms: number) => {
      const ahead = Date.parse(from) + ms - (await page.evaluate(() => Date.now()))
      if (ahead > 0) await page.clock.fastForward(ahead)
    }
    /** No red a few seconds before the two minutes of `from` are over: the page has a second to change its mind. Too slow to look in time: no word. */
    const notYet = async (from: string, why: string) => {
      await clockTo(from, WAIT_MS - 6_000)
      await page.waitForTimeout(1_000)
      const shown = await red.count()
      if ((await page.evaluate(() => Date.now())) < Date.parse(from) + WAIT_MS) expect(shown, why).toBe(0)
    }
    /** A helper answers the card of the person hurt, wherever they are on the floor. */
    const answers = async (helper: Tablet, word: 'coming' | 'cannot' | 'here' | 'withThem' | 'solved' | 'helped') => {
      const button = helper.page.locator('.fw-call[data-hurt="true"]').getByRole('button', { name: CALLS(`act.${word}`), exact: true }).first()
      // On a leader's list of baskets a call that somebody comes for is one line: it is opened first.
      const line = helper.page.locator('.fw-call-line[data-tone="danger"]').first()
      await expect(button.or(line).first()).toBeVisible({ timeout: 60_000 })
      if (!(await button.isVisible())) await press(line)
      await expect(button, `the card says "${CALLS(`act.${word}`)}"`).toBeVisible({ timeout: 60_000 })
      await helper.page.waitForTimeout(PAUSE_MS)
      await press(button)
    }

    await flow.step('a phone in the hand: "A piece is bad", tapped twice, calls nobody for a person who is hurt, though the red button stands under the second tap', async () => {
      const screen = page.viewportSize()!
      await page.setViewportSize({ width: 390, height: 844 })
      const picture = page.locator('.nds-floor-frame-main').getByRole('button', { name: startsWith(HELP('six.piece')) }).first()
      const mistake = page.getByRole('button', { name: HELP('action.mistake'), exact: true }).first()
      let tapped = false
      // On a slow machine the page may draw the red button too late for a double tap: then the call is taken back and it is tried again.
      for (let turn = 0; turn < 5 && !tapped; turn++) {
        await gotoSettled(page, '/floor/help')
        await quiet(page)
        await picture.waitFor({ timeout: 60_000 })
        const box = (await picture.boundingBox())!
        // In the lower part of the picture, where the red button stands from the first moment of the call until its card is there.
        const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.8]
        await page.evaluate(() => addEventListener('click', () => Object.assign(window, { tappedAt: performance.now() }), { capture: true, once: true }))
        await page.touchscreen.tap(x, y)
        // The red button stands under the finger: how long after the first tap?
        const after = await page.evaluate(async ([left, top]) => {
          const since = () => performance.now() - ((window as { tappedAt?: number }).tappedAt ?? performance.now())
          while (since() < 600 && !document.elementFromPoint(left!, top!)?.closest('[data-hurt-button]')) await new Promise(requestAnimationFrame)
          return since()
        }, [x, y])
        if (after > 400) {
          await press(mistake)
          await quiet(page)
          continue
        }
        await page.touchscreen.tap(x, y)
        tapped = true
      }
      expect(tapped, 'the red button stood where the picture was, a moment after the first tap (does it stand elsewhere now? then this step has nothing to prove)').toBe(true)
      await page.waitForTimeout(1_500)
      expect(new URL(page.url()).pathname, 'the page of an accident did not open').toBe('/floor/help')
      expect(await own(), 'the server: nobody was called for a person hurt').toBeNull()
      await flow.shot(page, 'floor-hurt-tapped-twice')
      await press(mistake)
      await quiet(page)
      await page.setViewportSize(screen)
    })

    await flow.step('one press calls: the caller stands on the accident page, the call is out', async () => {
      await gotoSettled(page, '/floor/help')
      await quiet(page)
      await press(page.locator('.nds-floor-frame-main').getByRole('button', { name: startsWith(HELP('six.hurt')) }).first(), 60_000)
      await page.waitForURL(/\/floor\/incident/, { timeout: 60_000 })
      await expect.poll(async () => (await own())?.status ?? null, { timeout: 60_000 }).not.toBeNull()
      expect((await own())!.comers, 'nobody comes yet').toEqual([])
      await expect(red, 'nobody said that they come, so nobody failed to').toHaveCount(0)
      await flow.shot(page, 'floor-hurt-called')
    })

    const said = await flow.step('a helper says "I am coming", a second one a moment later: the caller reads both, and no red', async () => {
      await answers(first, 'coming')
      await expect.poll(async () => (await own())!.comers.length, { timeout: 60_000 }).toBe(1)
      await expect(comes).toBeVisible({ timeout: 60_000 })
      await expect(onTheWay).toBeVisible({ timeout: 60_000 })
      // Far enough behind the first that the two minutes of the one and of the other cannot be taken for each other.
      await second.page.waitForTimeout(20_000)
      await answers(second, 'coming')
      await expect.poll(async () => (await own())!.comers.length, { timeout: 60_000 }).toBe(2)
      await expect(red).toHaveCount(0)
      const at = (await own())!.comers.map((comer) => comer.at).sort()
      expect(Date.parse(at[1]!) - Date.parse(at[0]!), 'the second word came later').toBeGreaterThan(10_000)
      return { first: at[0]!, second: at[1]! }
    })

    await flow.step('two minutes after the FIRST word nobody is there: the red line comes by itself, whatever the second one said', async () => {
      await notYet(said.first, 'not before the two minutes')
      await clockTo(said.first, WAIT_MS + MORE_MS)
      await expect(red).toBeVisible({ timeout: 30_000 })
      expect(await page.evaluate(() => Date.now()), 'before the second one’s own two minutes').toBeLessThan(Date.parse(said.second) + WAIT_MS)
      await expect(pressHere).toBeVisible()
      await expect(onTheWay, '"somebody is on the way" is no comfort any more').toHaveCount(0)
      expect((await own())!.comers.map((comer) => comer.here), 'the server: nobody is there').toEqual([null, null])
      await flow.shot(page, 'floor-hurt-nobody-came')
      for (const path of ['', '/help', '/mywork']) {
        await gotoSettled(page, `/floor${path}`)
        await expect(red, `the red line on /floor${path}`).toBeVisible({ timeout: 60_000 })
      }
      await gotoSettled(page, '/floor/incident')
      await expect(red).toBeVisible({ timeout: 60_000 })
    })

    await flow.step('somebody is there: they are asked once, and the red goes by itself', async () => {
      await answers(first, 'here')
      expect((await own())!.comers.every((comer) => comer.here === null), 'one press alone does not say it').toBe(true)
      await answers(first, 'withThem')
      await expect.poll(async () => (await own())!.comers.some((comer) => comer.here !== null), { timeout: 60_000 }).toBe(true)
      await expect(red).toHaveCount(0, { timeout: 90_000 })
      await expect(isThere).toBeVisible({ timeout: 60_000 })
      await flow.shot(page, 'floor-hurt-somebody-there')
    })

    await flow.step('who called calls again: nobody is there any more, and the two minutes start at that press, not at once', async () => {
      // The second one said long ago that they come, and never came: their old word must not make it red at once.
      const before = (await own())!
      expect(before.comers.filter((comer) => comer.here === null), 'the second one is still on their way').toHaveLength(1)
      await clockTo(said.second, WAIT_MS + MORE_MS)
      await page.waitForTimeout(1_000)
      await expect(red, 'their own two minutes are over, but somebody is there').toHaveCount(0)
      // The caller's clock was moved on till here: back to the true time, for the two minutes that begin now are counted from the server's.
      await page.clock.setSystemTime(new Date())
      // The old word is at least this much older than the press: so there is a moment when its two minutes are over and those of the press are not.
      await page.waitForTimeout(Math.max(0, Date.parse(said.second) + 15_000 - Date.now()))
      await press(page.getByRole('button', { name: CALLS('callAgain'), exact: true }).first(), 60_000)
      await expect.poll(async () => (await own())!.comers.map((comer) => comer.here), { timeout: 60_000 }).toEqual([null, null])
      const again = (await own())!
      expect(again.id, 'the same call').toBe(before.id)
      const [since, other] = again.comers.map((comer) => comer.at)
      expect(other, 'both begin at that press').toBe(since)
      expect(Date.parse(since!), 'counted from the press').toBeGreaterThan(Date.parse(said.second))
      await expect(onTheWay).toBeVisible({ timeout: 60_000 })
      await expect(red, 'not at once').toHaveCount(0)
      expect(Date.parse(since!) - Date.parse(said.second), 'the old word is older by more than the look needs').toBeGreaterThan(10_000)
      await notYet(since!, 'not before the two minutes of the press, though those of the second one’s old word are over')
      await clockTo(since!, WAIT_MS + MORE_MS)
      await expect(red, 'two minutes after the press').toBeVisible({ timeout: 30_000 })
      await flow.shot(page, 'floor-hurt-called-again')
    })

    await flow.step('it is over: "Solved", "Yes, helped", and no page of the floor carries the call any more', async () => {
      await answers(first, 'here')
      await answers(first, 'withThem')
      await answers(first, 'solved')
      await answers(first, 'helped')
      await expect.poll(own, { timeout: 60_000 }).toBeNull()
    })
  },
})
