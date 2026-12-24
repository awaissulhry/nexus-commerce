/**
 * The text rules (`/api/marketing-automation`, domain `marketing_content`) write over product texts. They run only when a person
 * presses "Run now": no job, no event and no Claude tool may start them, so a rule that is switched on changes nothing by itself.
 * This guard fails when another file names the domain; give the rules a page with a check first, then change it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'
import { RULE_DOMAINS } from '../services/automation/automation-stop.service.js'

const SRC = join(import.meta.dirname, '..')
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [join(dir, e.name)] : [])

it('only its own route knows the domain marketing_content: nothing starts these rules', () => {
  expect(files(SRC).filter(file => readFileSync(file, 'utf8').includes('marketing_content')).map(file => relative(SRC, file))).toEqual(['routes/marketing-automation.routes.ts'])
  expect(RULE_DOMAINS as readonly string[]).not.toContain('marketing_content')
})
