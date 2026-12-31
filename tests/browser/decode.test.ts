import { readFile } from 'node:fs/promises'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Page } from 'playwright-core'
import { decodeWav16, encodeWav16, renderCw } from '../../app/utils/cwSynth'
import { saved, startSite, stopSite, visit } from './site'
import { listen } from './sound'

/** The decode page around the decoder: starting, stopping, recording, and what goes wrong with audio inputs. */

beforeAll(startSite, 30_000)
afterAll(stopSite)

const LOG = 'morsey-decode-log-v1'
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const stop = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true })
const log = (page: Page) => page.evaluate(k => localStorage.getItem(k) ?? '', LOG)

async function decodeFile(page: Page, text: string) {
  const { samples, sampleRate } = renderCw({ text, wpm: 35, sampleRate: 8000, snrDb: 20, seed: 1 })
  await button(page, /Audio file/i).click()
  await page.locator('input[type=file]').setInputFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: Buffer.from(encodeWav16(samples, sampleRate)) })
  await page.waitForFunction(([k, want]) => localStorage.getItem(k!)?.includes(want!), [LOG, text], { timeout: 20_000 })
}

/** the next requests for an input fail the way a browser reports it, until `allowed` */
async function breakInput(page: Page, name: string) {
  await page.evaluate((errorName) => {
    const media = navigator.mediaDevices
    const real = media.getUserMedia.bind(media)
    ;(window as any).allowed = false
    media.getUserMedia = c => (window as any).allowed ? real(c) : Promise.reject(new DOMException('no', errorName))
  }, name)
}

describe.concurrent('listening', () => {
  it('starts by itself, stops and starts again', async () => {
    const { page, problems } = await visit('/decode/')
    await stop(page).click()
    await button(page, 'Start listening').click()
    await stop(page).waitFor()
    expect(await problems()).toEqual([])
  })

  it('goes on while you look at another page', async () => {
    const { page } = await visit('/decode/')
    await stop(page).waitFor()
    await page.locator('header').getByRole('link', { name: 'Stats' }).first().click()
    await page.getByTitle('Stream decoder running').waitFor()
    await page.locator('header').getByRole('link', { name: 'Decode' }).first().click()
    await stop(page).waitFor()
  })

  it.each([
    ['NotAllowedError', 'Audio capture was denied'],
    ['NotFoundError', 'No audio input device found'],
    ['NotReadableError', 'The selected input isn’t available']
  ])('says what is wrong on %s, and works once that is fixed', async (name, message) => {
    const { page, problems } = await visit('/decode/')
    await stop(page).click()
    await breakInput(page, name)
    await button(page, 'Start listening').click()
    await page.getByText(message).waitFor()
    await page.evaluate(() => { (window as any).allowed = true })
    await button(page, 'Start listening').click()
    await stop(page).waitFor()
    expect(await page.getByText(message).isVisible()).toBe(false)
    expect(await problems()).toEqual([])
  })

  it('a microphone mutes the keyer\'s own tone, and stopping gives it back', async () => {
    const { page } = await visit('/decode/')
    await stop(page).waitFor()
    await button(page, /^Microphone/i).click()
    await button(page, 'Start listening').click()
    await page.getByText('Keyer sidetone is muted while the microphone is live.').waitFor()
    const sound = await listen(page)
    const go = (name: string) => page.locator('header').getByRole('link', { name }).first().click()
    const hold = async () => {
      await go('Send')
      await page.getByRole('heading', { name: 'Sending Practice' }).waitFor()
      // whichever key type is the default: Space is a straight key, [ a paddle
      await page.evaluate(() => { for (const code of ['Space', 'BracketLeft']) window.dispatchEvent(new KeyboardEvent('keydown', { code })) })
    }
    await hold()
    expect(await sound.heardIn(700)).toBe(false)
    await go('Decode')
    await stop(page).click()
    await hold()
    await sound.tone()
  })
})

describe.concurrent('the decoded text', () => {
  it('survives stopping, a second recording and a reload; only Clear empties it', async () => {
    const { page, problems } = await visit('/decode/')
    await decodeFile(page, 'CQ DE W1AW')
    await decodeFile(page, 'TNX 73')
    await page.reload()
    await page.getByRole('link', { name: 'W1AW' }).first().waitFor()
    expect((await log(page)).split('\n').map(l => l.trim()).filter(Boolean)).toEqual(['CQ DE W1AW', 'TNX 73'])
    await button(page, 'Clear').first().click()
    await page.waitForFunction(k => !localStorage.getItem(k), LOG)
    await page.reload()
    // an empty terminal means something only once the app has restored the log
    await page.waitForFunction(() => (window as any).useNuxtApp?.().isHydrating === false)
    expect(await page.getByRole('link', { name: 'W1AW' }).count()).toBe(0)
    expect(await problems()).toEqual([])
  })
})

describe.concurrent('recording', () => {
  /** whole seconds in the take, as its button shows them */
  const shown = async (page: Page, title: string | RegExp = /(pause|resume) the take/i) => {
    const [, min, sec] = (await page.getByTitle(title).innerText()).match(/(\d+):(\d\d)/)!
    return Number(min) * 60 + Number(sec)
  }
  // by the take's own length, not the clock: on a busy machine the sound arrives late
  const reaches = (page: Page, seconds: number) =>
    page.waitForFunction((want) => {
      const [, min, sec] = document.querySelector('[title="Pause the take"]')?.textContent?.match(/(\d+):(\d\d)/) ?? []
      return Number(min) * 60 + Number(sec) >= want
    }, seconds, { timeout: 15_000 })

  it('a take pauses with Stop, goes on afterwards, and exports as a playable WAV', async () => {
    const { page, problems } = await visit('/decode/')
    await stop(page).waitFor()
    await button(page, /^Rec$/).click()
    await reaches(page, 1)
    await stop(page).click()
    await button(page, 'Export').waitFor() // still there, paused
    const before = await shown(page)
    await button(page, 'Start listening').click()
    await stop(page).waitFor()
    await page.getByTitle('Resume the take').click()
    expect(await shown(page, 'Pause the take')).toBeGreaterThanOrEqual(before) // not a new take
    await reaches(page, before + 2) // the pretend input beeps once a second
    await page.getByTitle('Pause the take').click()
    const total = await shown(page)

    const download = page.waitForEvent('download')
    await button(page, 'Export').click()
    const bytes = await readFile((await (await download).path())!)
    const { samples, sampleRate } = decodeWav16(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    expect(Math.floor(samples.length / sampleRate)).toBe(total)
    expect(samples.some(v => Math.abs(v) > 0.02)).toBe(true)
    await button(page, /^Rec$/).waitFor() // ready for the next take
    expect(await problems()).toEqual([])
  })
})

describe.concurrent('settings', () => {
  it('are remembered', async () => {
    const { page } = await visit('/decode/')
    await button(page, 'manual').click()
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('morsey-decode-v1') ?? '{}').thresholdMode === 'manual')
    await page.reload()
    await page.getByText('Key-down level').waitFor()
    expect((await saved(page, 'morsey-decode-v1')).thresholdMode).toBe('manual')
  })
})
