import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { saved, startSite, stopSite, visit } from './site'

/**
 * Progress exists only in the visitor's browser: these are the ways it could
 * be lost. How it is earned is in tests/progressRules.test.ts.
 */

beforeAll(startSite, 30_000)
afterAll(stopSite)

const KEY = 'morsey-progress-v1'
const EARNED = {
  xp: 950, streakDays: 6, lastPracticeDay: '2026-12-01', localDays: true, totalAnswers: 80, totalCorrect: 76,
  koch: { lesson: 7, window: [true, true, false], attemptsInLesson: 3 },
  chars: { K: { seen: 40, correct: 39 } },
  phraseStreaks: { CQ: 3 },
  history: { '2026-12-01': { answers: 80, correct: 76, xp: 950 } },
  settings: { myCall: 'W1AW', charWpm: 25 }
}

/** another tab of the same browser */
async function secondTab(page: Page): Promise<Page> {
  const tab = await page.context().newPage()
  await tab.goto(page.url())
  await tab.waitForFunction(() => (window as any).useNuxtApp?.().isHydrating === false)
  return tab
}

/** answer one character right on Learn */
async function answer(page: Page) {
  await page.evaluate(() => { Math.random = () => 0 }) // the first lesson's K
  const start = page.getByRole('button', { name: 'Start training' })
  if (await start.isVisible()) await start.click()
  await page.getByText('Listening…').waitFor()
  await page.keyboard.press('k')
  await page.getByText('Correct!').waitFor()
}

const answersSaved = (page: Page, n: number) =>
  page.waitForFunction(([k, count]) => JSON.parse(localStorage.getItem(k as string) ?? '{}').totalAnswers === count, [KEY, n] as const)

describe('two tabs open', () => {
  it('neither erases what the other earned', async () => {
    const { page: one, problems } = await visit('/learn/')
    const two = await secondTab(one)
    await answer(one)
    await answer(one)
    await answersSaved(one, 2)
    await two.getByText('2 / 30').waitFor()
    await answer(two)
    await answersSaved(two, 3)
    await one.getByText('3 / 30').waitFor()
    expect((await saved(one, KEY)).koch.window).toEqual([true, true, true])
    expect(await problems()).toEqual([])
  })

  it('a tab that missed the news catches up when it is shown again', async () => {
    const { page } = await visit('/learn/')
    // a tab's own writes raise no storage event in it, like news missed while frozen
    await page.evaluate(([k, state]) => localStorage.setItem(k as string, JSON.stringify(state)), [KEY, EARNED] as const)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.getByText('Lesson 7 /').waitFor()
  })

  it('taking over the other tab\'s progress is not saved back', async () => {
    const { page: one } = await visit('/learn/')
    const two = await secondTab(one)
    // only the progress key: Nuxt's color mode saves its own once the browser is idle
    await two.evaluate((key) => {
      const set = Storage.prototype.setItem
      ;(window as any).writes = 0
      Storage.prototype.setItem = function (...a) { if (a[0] === key) (window as any).writes++; return set.apply(this, a) }
    }, KEY)
    await answer(one)
    await two.getByText('1 / 30').waitFor()
    await two.waitForTimeout(300)
    expect(await two.evaluate(() => (window as any).writes)).toBe(0)
  })
})

describe('backup and reset, on Settings', () => {
  it('an exported backup brings everything back after a reset', async () => {
    const { page, problems } = await visit('/settings/', { [KEY]: EARNED })
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export' }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^morsey-progress-\d{4}-\d\d-\d\d\.json$/)
    const backup = await readFile((await file.path())!)
    expect(JSON.parse(backup.toString())).toMatchObject(EARNED)

    await page.getByRole('button', { name: 'Reset…' }).click()
    await page.getByRole('button', { name: 'Yes, reset everything' }).click()
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)!).xp === 0, KEY)
    // a reset is of progress, not of who you are
    expect(await saved(page, KEY)).toMatchObject({ koch: { lesson: 1 }, chars: {}, settings: { myCall: 'W1AW' } })

    await page.locator('input[type=file]').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: backup })
    await page.getByText('950 XP').waitFor()
    await page.getByRole('button', { name: 'Replace with backup' }).click()
    await page.getByText('Progress imported.').waitFor()
    await page.reload()
    expect(await saved(page, KEY)).toMatchObject(EARNED)
    expect(await problems()).toEqual([])
  })

  it('a file that is not a backup changes nothing', async () => {
    const { page } = await visit('/settings/', { [KEY]: EARNED })
    const pick = (text: string) => page.locator('input[type=file]')
      .setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(text) })
    await pick('not json')
    await page.getByText('That file is not valid JSON.').waitFor()
    await pick('{"hello":1}')
    await page.getByText('does not look like a Morsey progress backup').waitFor()
    expect(await saved(page, KEY)).toMatchObject(EARNED)
  })

  it('nothing is replaced or reset without the second click', async () => {
    const { page } = await visit('/settings/', { [KEY]: EARNED })
    await page.locator('input[type=file]').setInputFiles({
      name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...EARNED, xp: 1 }))
    })
    await page.getByRole('button', { name: 'Replace with backup' }).waitFor()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Reset…' }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect((await saved(page, KEY)).xp).toBe(950)
  })
})

describe('a browser that is never idle', () => {
  it('still loads and saves', async () => {
    const { page: any } = await visit('/about/', { [KEY]: EARNED })
    const page = await any.context().newPage()
    await page.addInitScript(() => { window.requestIdleCallback = () => 0 })
    await page.goto(any.url().replace('/about/', '/learn/'))
    await page.getByText('Lesson 7 /').waitFor()
    await page.getByRole('link', { name: 'Settings' }).first().click()
    await page.getByPlaceholder('N0CALL').fill('K1ABC')
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)!).settings.myCall === 'K1ABC', KEY)
    expect((await saved(page, KEY)).xp).toBe(950)
  })
})

describe('damaged or old saved data', () => {
  it.each(['{"xp": 12', 'null', '[]', '"hello"'])('the app still opens and works with %s in storage', async (raw) => {
    const { page, problems } = await visit('/about/')
    await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [KEY, raw])
    await page.goto(page.url().replace('/about/', '/learn/'))
    await answer(page)
    await answersSaved(page, 1)
    expect(await problems()).toEqual([])
  })

  it('a save from an older version keeps its progress and gains the newer settings', async () => {
    const { page } = await visit('/learn/', { [KEY]: { xp: 300, koch: { lesson: 1, window: [true, true] }, settings: { charWpm: 22 } } })
    await page.getByText('2 / 30').waitFor()
    await answer(page)
    await answersSaved(page, 1)
    expect(await saved(page, KEY)).toMatchObject({ xp: 311, koch: { window: [true, true, true] }, settings: { charWpm: 22, sendWpm: 12 } })
  })
})
