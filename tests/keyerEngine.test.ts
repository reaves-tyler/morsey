import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { KeyerEngine, type KeyerConfig } from '../app/utils/keyerEngine'

/**
 * Deterministic tests for the keyer state machines, run under fake timers.
 * At the default 12 WPM test speed one unit (dit) is exactly 100 ms:
 * dit = 100, dah = 300, inter-element gap = 100, fresh manual dah
 * threshold = 200. Manual keying (straight key, bug dahs) commits a letter
 * after 450 ms of silence and a word gap after 1200; machine-timed elements
 * (iambic, bug dits) do it 4 and 8 dits after the tone ends — 400 and 800.
 */

function makeHarness(cfg: Partial<KeyerConfig> = {}) {
  const config: KeyerConfig = { keyType: 'iambic-a', paddleReverse: false, sendWpm: 12, ...cfg }
  const state = {
    symbols: '', decoded: '', tone: false, toneCount: 0, adaptive: 0, preview: '' as string,
    manual: [] as { el: string, dur: number, gap: number }[]
  }
  const engine = new KeyerEngine({
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
    config: () => config,
    onToneStart: () => { state.tone = true; state.toneCount++ },
    onToneEnd: () => { state.tone = false },
    onSymbols: (s) => { state.symbols = s },
    onLetter: (c) => { state.decoded += c },
    // Same guard as the app adapter: silence only counts as a word boundary
    // when there is decoded text that isn't already spaced
    onWordGap: () => {
      if (state.decoded && !state.decoded.endsWith(' ')) state.decoded += ' '
    },
    onHoldPreview: (p) => { state.preview = p },
    onAdaptiveDit: (ms) => { state.adaptive = ms },
    onManualElement: (el, dur, gap) => { state.manual.push({ el, dur, gap }) }
  })
  return { engine, config, state }
}

const tick = (ms: number) => vi.advanceTimersByTime(ms)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('straight key', () => {
  it('classifies a short tap as a dit and decodes E', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    expect(state.tone).toBe(true)
    tick(80)
    engine.contactUp('tip')
    expect(state.tone).toBe(false)
    expect(state.symbols).toBe('.')
    tick(450)
    expect(state.decoded).toBe('E')
  })

  it('classifies a long hold as a dah and decodes T', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    tick(400)
    engine.contactUp('tip')
    expect(state.symbols).toBe('-')
    tick(450)
    expect(state.decoded).toBe('T')
  })

  it('inserts a word gap after enough silence', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    tick(80)
    engine.contactUp('tip')
    tick(1200)
    expect(state.decoded).toBe('E ')
  })

  it('ignores the ring contact entirely (mono-plug safety)', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('ring')
    expect(state.tone).toBe(false)
    tick(500)
    engine.contactUp('ring')
    tick(2000)
    expect(state.symbols).toBe('')
    expect(state.decoded).toBe('')
  })

  it('discards sub-debounce contact bounce', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    tick(10)
    engine.contactUp('tip')
    tick(2000)
    expect(state.symbols).toBe('')
    expect(state.decoded).toBe('')
  })

  it('shows a live hold preview that flips to dah at the threshold', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    expect(state.preview).toBe('.')
    tick(250) // past the fresh 200 ms threshold
    expect(state.preview).toBe('-')
    engine.contactUp('tip')
    expect(state.preview).toBe('')
  })

  it('reports manual element timings for fist analysis', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    tick(80)
    engine.contactUp('tip') // dit, first of run
    tick(120)
    engine.contactDown('tip')
    tick(320)
    engine.contactUp('tip') // dah, 120 ms gap before
    expect(state.manual).toEqual([
      { el: '.', dur: 80, gap: -1 },
      { el: '-', dur: 320, gap: 120 }
    ])
  })

  it('calibrates the dit estimate toward the operator', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    tick(150) // slow dit (still < 200 threshold)
    engine.contactUp('tip')
    // est' = 0.7 * 100 + 0.3 * 150
    expect(state.adaptive).toBeCloseTo(115, 5)
    expect(engine.dahThresholdMs()).toBe(230)
  })
})

describe('iambic A', () => {
  it('streams machine-timed dits while the dit paddle is held', () => {
    const { engine, state } = makeHarness({ keyType: 'iambic-a' })
    engine.contactDown('tip')
    tick(560) // three full dit cycles (100 on + 100 off each)
    engine.contactUp('tip')
    tick(600)
    expect(state.decoded).toBe('S')
  })

  it('alternates on squeeze and stops clean on release (no memory)', () => {
    const { engine, state } = makeHarness({ keyType: 'iambic-a' })
    engine.contactDown('tip')
    tick(10)
    engine.contactDown('ring')
    tick(440) // dit 0-100, gap to 200, dah 200-500: release mid-dah
    engine.contactUp('tip')
    engine.contactUp('ring')
    tick(600) // past the letter commit (4 dits after the tone), short of the word gap (8)
    expect(state.decoded).toBe('A') // .- with NO trailing memory element
  })
})

describe('iambic B', () => {
  it('adds exactly one opposite element when a squeeze is released mid-element', () => {
    const { engine, state } = makeHarness({ keyType: 'iambic-b' })
    engine.contactDown('tip')
    tick(10)
    engine.contactDown('ring')
    tick(440) // release mid-dah, squeeze latched
    engine.contactUp('tip')
    engine.contactUp('ring')
    tick(800) // memory dit ends at 700: letter commits at 1100, word gap at 1500
    expect(state.decoded).toBe('R') // .-. — the Curtis-B memory dit
  })

  it('adds no memory element without a squeeze', () => {
    const { engine, state } = makeHarness({ keyType: 'iambic-b' })
    engine.contactDown('tip')
    tick(150) // release during the inter-element gap
    engine.contactUp('tip')
    tick(600) // past the letter commit (4 dits after the tone), short of the word gap (8)
    expect(state.decoded).toBe('E')
  })
})

describe('dit/dah memory (both iambic modes)', () => {
  for (const keyType of ['iambic-a', 'iambic-b'] as const) {
    it(`${keyType}: a dit tapped and released during a dah is still sent`, () => {
      const { engine, state } = makeHarness({ keyType })
      engine.contactDown('ring') // dah 0-300
      tick(50)
      engine.contactUp('ring')
      tick(100)
      engine.contactDown('tip') // tap at 150-200, long gone by the decision at 400
      tick(50)
      engine.contactUp('tip')
      tick(900) // dit 400-500, letter at 900
      expect(state.decoded).toBe('N')
    })

    it(`${keyType}: a dit tapped during the space after a dah is still sent`, () => {
      const { engine, state } = makeHarness({ keyType })
      engine.contactDown('ring')
      tick(50)
      engine.contactUp('ring')
      tick(280)
      engine.contactDown('tip') // 330-360, inside the 300-400 space
      tick(30)
      engine.contactUp('tip')
      tick(700)
      expect(state.decoded).toBe('N')
    })

    it(`${keyType}: a second tap of the same paddle during its own element queues one more`, () => {
      const { engine, state } = makeHarness({ keyType })
      engine.contactDown('tip') // dit 0-100
      tick(30)
      engine.contactUp('tip')
      tick(30)
      engine.contactDown('tip') // second tap at 60-90
      tick(30)
      engine.contactUp('tip')
      tick(800) // second dit 200-300, letter at 700
      expect(state.decoded).toBe('I')
    })

    it(`${keyType}: a tap sends one element, not a stream`, () => {
      const { engine, state } = makeHarness({ keyType })
      engine.contactDown('ring')
      tick(50)
      engine.contactUp('ring')
      tick(100)
      engine.contactDown('tip')
      tick(50)
      engine.contactUp('tip')
      tick(900)
      expect(state.toneCount).toBe(2)
    })

    it(`${keyType}: contact bounce as an element starts does not double it`, () => {
      const { engine, state } = makeHarness({ keyType })
      engine.contactDown('tip')
      tick(2)
      engine.contactUp('tip')
      tick(2)
      engine.contactDown('tip') // re-closes 4 ms in: bounce
      tick(40)
      engine.contactUp('tip')
      tick(700)
      expect(state.decoded).toBe('E')
    })
  }

  it('a held squeeze released mid-element: B finishes the alternation, A stops', () => {
    // Dah first, squeeze held from 10 ms: dah 0-300, dit 400-500, dah 600-900.
    // Released at 700, mid-way through the second dah, with no new press
    // during it — only the squeeze held as that dah began can arm the B dit.
    const run = (keyType: 'iambic-a' | 'iambic-b') => {
      const { engine, state } = makeHarness({ keyType })
      engine.contactDown('ring')
      tick(10)
      engine.contactDown('tip')
      tick(690)
      engine.contactUp('tip')
      engine.contactUp('ring')
      tick(900)
      return state.decoded
    }
    expect(run('iambic-b')).toBe('C') // -.-.
    expect(run('iambic-a')).toBe('K') // -.-
  })
})

describe('machine-timed spacing follows the keyer speed', () => {
  it('commits the letter and the word gap in dits, with no millisecond floor', () => {
    // 24 WPM: dit 50 ms. Tone ends at 50; letter at 4 dits (250), word at 8 (450).
    const { engine, state } = makeHarness({ keyType: 'iambic-a', sendWpm: 24 })
    engine.contactDown('tip')
    tick(20)
    engine.contactUp('tip')
    tick(220) // t = 240
    expect(state.decoded).toBe('')
    tick(20) // t = 260
    expect(state.decoded).toBe('E')
    tick(180) // t = 440
    expect(state.decoded).toBe('E')
    tick(20) // t = 460
    expect(state.decoded).toBe('E ')
  })

  it('the same keying is the same letters at any speed', () => {
    // Two dits a letter gap apart (next press 5 dits after the tone ends)
    for (const sendWpm of [12, 20, 30, 40]) {
      const u = 1200 / sendWpm
      const { engine, state } = makeHarness({ keyType: 'iambic-b', sendWpm })
      engine.contactDown('tip')
      tick(u / 2)
      engine.contactUp('tip')
      tick(u / 2 + 5 * u)
      engine.contactDown('tip')
      tick(u / 2)
      engine.contactUp('tip')
      tick(u / 2 + 5 * u)
      expect(state.decoded, `${sendWpm} WPM`).toBe('EE')
    }
  })

  it('does not let late timers push the following elements back', () => {
    // A host whose timers all fire 7 ms late, as a busy main thread does
    let now = 0
    let seq = 0
    const timers: { id: number, at: number, fn: () => void }[] = []
    const toneStarts: number[] = []
    const engine = new KeyerEngine({
      now: () => now,
      setTimer: (fn, ms) => { timers.push({ id: ++seq, at: now + ms + 7, fn }); return seq },
      clearTimer: (h) => {
        const i = timers.findIndex(t => t.id === h)
        if (i !== -1) timers.splice(i, 1)
      },
      config: () => ({ keyType: 'iambic-a', paddleReverse: false, sendWpm: 12 }),
      onToneStart: () => { toneStarts.push(now) },
      onToneEnd: () => {},
      onSymbols: () => {},
      onLetter: () => {},
      onWordGap: () => {},
      onHoldPreview: () => {},
      onAdaptiveDit: () => {}
    })
    engine.contactDown('tip')
    while (toneStarts.length < 6) {
      timers.sort((a, b) => a.at - b.at)
      const next = timers.shift()!
      now = next.at
      next.fn()
    }
    // Dits belong at 0, 200, 400 … — each at most one timer late, never 14 ms per dit
    toneStarts.forEach((t, i) => expect(t - i * 200).toBeLessThanOrEqual(7))
  })
})

describe('paddle reverse', () => {
  it('swaps tip to dah', () => {
    const { engine, state } = makeHarness({ keyType: 'iambic-a', paddleReverse: true })
    engine.contactDown('tip')
    tick(150)
    engine.contactUp('tip')
    tick(600) // past the letter commit (4 dits after the tone), short of the word gap (8)
    expect(state.decoded).toBe('T')
  })
})

describe('bug', () => {
  it('streams automatic dits on the dit lever', () => {
    const { engine, state } = makeHarness({ keyType: 'bug' })
    engine.contactDown('tip')
    tick(560)
    engine.contactUp('tip')
    tick(600)
    expect(state.decoded).toBe('S')
  })

  it('keys manual dahs on the other lever', () => {
    const { engine, state } = makeHarness({ keyType: 'bug' })
    engine.contactDown('ring')
    tick(400)
    engine.contactUp('ring')
    tick(1000)
    expect(state.decoded).toBe('T')
  })

  it('mixes auto dits and a manual dah into one letter', () => {
    const { engine, state } = makeHarness({ keyType: 'bug' })
    engine.contactDown('tip') // two auto dits: cycles end at 200 and 400
    tick(360)
    engine.contactUp('tip')
    tick(60) // brief human transition, well inside the letter gap
    engine.contactDown('ring')
    tick(320)
    engine.contactUp('ring')
    tick(1000)
    expect(state.decoded).toBe('U') // ..-
  })
})

describe('feel knobs — the rig menu', () => {
  it('weight stretches iambic dahs (dah = weight × dit)', () => {
    // At weight 4 a dah is 400 ms. Holding dah for 450 ms covers one
    // dah (400) but releases during its gap → single 'T'. At the standard
    // weight 3 the same hold reaches a second dah → 'M'.
    const heavy = makeHarness({ keyType: 'iambic-a', weight: 4 })
    heavy.engine.contactDown('ring')
    tick(450)
    heavy.engine.contactUp('ring')
    tick(700)
    expect(heavy.state.decoded).toBe('T')

    const standard = makeHarness({ keyType: 'iambic-a' })
    standard.engine.contactDown('ring')
    tick(450)
    standard.engine.contactUp('ring')
    tick(700)
    expect(standard.state.decoded).toBe('M')
  })

  it('dah threshold moves the manual classification boundary', () => {
    // 170 ms press at 12 WPM (unit 100 ms): below the default 200 ms
    // threshold it's a dit; with the knob at 1.6 (=160 ms) it's a dah.
    const tight = makeHarness({ keyType: 'straight', dahThresholdUnits: 1.6, adaptive: false })
    tight.engine.contactDown('tip')
    tick(170)
    tight.engine.contactUp('tip')
    expect(tight.state.symbols).toBe('-')

    const standard = makeHarness({ keyType: 'straight', adaptive: false })
    standard.engine.contactDown('tip')
    tick(170)
    standard.engine.contactUp('tip')
    expect(standard.state.symbols).toBe('.')
  })

  it('adaptive off keeps a fixed threshold derived from the keyer speed', () => {
    const { engine, state } = makeHarness({ keyType: 'straight', adaptive: false })
    engine.contactDown('tip')
    tick(150) // a slow dit that would normally recalibrate
    engine.contactUp('tip')
    expect(state.adaptive).toBe(0) // no calibration event
    expect(engine.dahThresholdMs()).toBe(200) // still nominal 2 × 100 ms
  })

  it('debounce knob sets the chatter cutoff', () => {
    const strict = makeHarness({ keyType: 'straight', debounceMs: 50 })
    strict.engine.contactDown('tip')
    tick(30)
    strict.engine.contactUp('tip')
    expect(strict.state.symbols).toBe('') // 30 ms discarded under a 50 ms floor

    const loose = makeHarness({ keyType: 'straight', debounceMs: 10 })
    loose.engine.contactDown('tip')
    tick(30)
    loose.engine.contactUp('tip')
    expect(loose.state.symbols).toBe('.') // same press accepted
  })

  it('letter/word gap knobs change decoder patience', () => {
    // letterGapUnits 3 at 12 WPM → commit at max(300, 3×112.5) = 337.5 ms
    const quick = makeHarness({ keyType: 'straight', letterGapUnits: 3, wordGapUnits: 6 })
    quick.engine.contactDown('tip')
    tick(80)
    quick.engine.contactUp('tip')
    tick(330)
    expect(quick.state.decoded).toBe('') // just before commit
    tick(20)
    expect(quick.state.decoded).toBe('E') // committed ~150 ms sooner than default
    tick(600) // word gap at 6×150 = 900 total
    expect(quick.state.decoded).toBe('E ')
  })
})

describe('unknown patterns', () => {
  // Straight key at 12 WPM: 80 ms tap = dit, 400 ms hold = dah, 100 ms gap
  function key(engine: ReturnType<typeof makeHarness>['engine'], pattern: string) {
    for (const el of pattern) {
      engine.contactDown('tip')
      tick(el === '.' ? 80 : 400)
      engine.contactUp('tip')
      tick(100)
    }
    tick(450)
  }

  it('prints a pattern that matches no character as *, never as ?', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    key(engine, '..--.') // one dit short of a question mark
    expect(state.decoded).toBe('*')
    expect(state.decoded).not.toBe('?')
  })

  it('still decodes the real question mark', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    key(engine, '..--..')
    expect(state.decoded).toBe('?')
  })

  it('never lets a botched character equal any ITU target', async () => {
    const { REVERSE_MORSE } = await import('../app/utils/morse')
    const { engine, state } = makeHarness({ keyType: 'straight' })
    key(engine, '........') // 8 dits: not a character (the error prosign)
    expect(Object.values(REVERSE_MORSE)).not.toContain(state.decoded)
  })
})

describe('housekeeping', () => {
  it('clear() drops pending symbols so no letter commits', () => {
    const { engine, state } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    tick(80)
    engine.contactUp('tip')
    engine.clear()
    tick(2000)
    expect(state.symbols).toBe('')
    expect(state.decoded).toBe('')
  })

  it('reset() mid-element silences the tone and commits nothing', () => {
    const { engine, state } = makeHarness({ keyType: 'iambic-a' })
    engine.contactDown('tip')
    tick(50) // mid-dit
    engine.reset()
    expect(state.tone).toBe(false)
    tick(2000)
    expect(state.symbols).toBe('')
    expect(state.decoded).toBe('')
  })

  it('follows live key-type changes from config', () => {
    const { engine, state, config } = makeHarness({ keyType: 'straight' })
    engine.contactDown('tip')
    tick(80)
    engine.contactUp('tip')
    tick(450)
    config.keyType = 'iambic-a'
    engine.contactDown('tip')
    tick(160)
    engine.contactUp('tip')
    tick(600) // past the letter commit (4 dits after the tone), short of the word gap (8)
    expect(state.decoded).toBe('EE')
  })
})
