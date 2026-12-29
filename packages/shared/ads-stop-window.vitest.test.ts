import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { STOP_WINDOW_MS, STOP_WINDOW_SECONDS } from './ads-stop-window.js'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('the time to stop a change', () => {
  it('is 20 seconds, in one place', () => {
    expect([STOP_WINDOW_SECONDS, STOP_WINDOW_MS]).toEqual([20, 20_000])
  })

  it('every place that waits or says it takes the value from here', () => {
    for (const [path, name] of [
      ['apps/api/src/services/advertising/stop-window.ts', 'PERSON_STOP_WINDOW_MS = STOP_WINDOW_MS'],
      ['apps/api/src/services/agent-fleet/approval-inbox.service.ts', 'UNDO_WINDOW_MS = STOP_WINDOW_MS'],
      ['apps/web/src/app/marketing/ads/_parts/stopTime.ts', 'WAIT_SECONDS = STOP_WINDOW_SECONDS'],
      ['apps/web/src/app/marketing/ads/_parts/stopTime.ts', 'BRAIN_SECONDS = STOP_WINDOW_SECONDS'],
      ['apps/web/src/app/marketing/ads/_parts/press.ts', 'now + WAIT_SECONDS * 1000'],
      ['apps/web/src/app/marketing/ads/rules-automation/negative-targeting/waste/useWasteTasks.tsx', "import { stopAtOf } from '../../../_parts/stopTime'"],
      ['apps/web/src/app/marketing/ads/rules-automation/negative-targeting/waste/wasteCalls.ts', "import { byPress } from '../../../_parts/press'"],
    ]) expect(read(path!), path).toContain(name)
  })
})
