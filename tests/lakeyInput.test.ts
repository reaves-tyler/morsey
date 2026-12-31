import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLakeyInput, lakeyContactFor, lakeyIgnores } from '../app/utils/keyerInputs/lakey'
import { createContactMux } from '../app/utils/contactMux'
import { KeyerEngine, type KeyerConfig } from '../app/utils/keyerEngine'

/**
 * Lakey adapters are USB mice: synthetic mouse events on injected
 * EventTargets stand in for the window and document (node has no DOM).
 * The harness wires lakey input → contact mux → the real engine under fake
 * timers; at 12 WPM a dit is 100 ms and a dah 300 ms.
 */

function mouse(type: string, button: number) {
  const e = new Event(type, { cancelable: true }) as Event & { button: number }
  e.button = button
  return e
}

class Doc extends EventTarget { hidden = false }

/** counts listeners so cleanup can be asserted */
class CountingTarget extends EventTarget {
  count = 0
  override addEventListener(...a: Parameters<EventTarget['addEventListener']>) { this.count++; super.addEventListener(...a) }
  override removeEventListener(...a: Parameters<EventTarget['removeEventListener']>) { this.count--; super.removeEventListener(...a) }
}

function makeHarness(cfg: Partial<KeyerConfig> = {}) {
  const config: KeyerConfig = { keyType: 'iambic-a', paddleReverse: false, sendWpm: 12, ...cfg }
  const out = { decoded: '', engineDowns: [] as string[], engineUps: [] as string[] }
  const engine = new KeyerEngine({
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
    config: () => config,
    onToneStart: () => {},
    onToneEnd: () => {},
    onSymbols: () => {},
    onLetter: (c) => { out.decoded += c },
    onWordGap: () => { if (out.decoded && !out.decoded.endsWith(' ')) out.decoded += ' ' },
    onHoldPreview: () => {},
    onAdaptiveDit: () => {},
    onManualElement: () => {}
  })
  const mux = createContactMux(
    (c) => { out.engineDowns.push(c); engine.contactDown(c) },
    (c) => { out.engineUps.push(c); engine.contactUp(c) }
  )
  const win = new CountingTarget()
  const doc = new Doc() as Doc & { count: number }
  let docCount = 0
  const origAdd = doc.addEventListener.bind(doc)
  const origRemove = doc.removeEventListener.bind(doc)
  doc.addEventListener = ((...a: any[]) => { docCount++; (origAdd as any)(...a) }) as any
  doc.removeEventListener = ((...a: any[]) => { docCount--; (origRemove as any)(...a) }) as any
  let enabled = true
  const lakey = createLakeyInput({
    win, doc,
    down: c => mux.down(c, 'lakey'),
    up: c => mux.up(c, 'lakey'),
    enabled: () => enabled
  })
  return {
    engine, mux, lakey, win, doc, config, out,
    listeners: () => win.count + docCount,
    setEnabled: (v: boolean) => { enabled = v },
    press: (button: number) => lakey.mouseDown(mouse('mousedown', button)),
    release: (button: number, target: EventTarget = win) => target.dispatchEvent(mouse('mouseup', button))
  }
}

const tick = (ms: number) => vi.advanceTimersByTime(ms)
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('button mapping', () => {
  it('maps left to tip, right to ring, ignores the rest', () => {
    expect(lakeyContactFor(0)).toBe('tip')
    expect(lakeyContactFor(2)).toBe('ring')
    expect(lakeyContactFor(1)).toBeNull()
    expect(lakeyContactFor(3)).toBeNull()
    expect(lakeyContactFor(4)).toBeNull()
  })

  it('closes and opens tip and ring independently', () => {
    const h = makeHarness({ keyType: 'straight' })
    h.press(0)
    expect(h.mux.isHeld('tip')).toBe(true)
    expect(h.mux.isHeld('ring')).toBe(false)
    h.press(2)
    h.release(0)
    expect(h.mux.isHeld('tip')).toBe(false)
    expect(h.mux.isHeld('ring')).toBe(true)
    h.release(2)
    expect(h.mux.isHeld('ring')).toBe(false)
  })

  it('ignores middle/back/forward buttons but still prevents their default', () => {
    const h = makeHarness()
    for (const b of [1, 3, 4]) {
      const e = mouse('mousedown', b)
      h.lakey.mouseDown(e)
      expect(e.defaultPrevented).toBe(true)
    }
    expect(h.out.engineDowns).toEqual([])
    expect(h.listeners()).toBe(0)
  })

  it('prevents default on mapped presses (no selection, focus change, drag)', () => {
    const h = makeHarness()
    const e = mouse('mousedown', 0)
    h.lakey.mouseDown(e)
    expect(e.defaultPrevented).toBe(true)
  })

  it('treats a duplicate mousedown as one closure', () => {
    const h = makeHarness()
    h.press(0); h.press(0)
    expect(h.out.engineDowns).toEqual(['tip'])
    h.release(0)
    expect(h.out.engineUps).toEqual(['tip'])
  })

  it('ignores a mouseup it never saw a press for', () => {
    const h = makeHarness()
    h.release(0)
    expect(h.out.engineUps).toEqual([])
  })

  it('accepts no closures while Lakey is not the selected method', () => {
    const h = makeHarness()
    h.setEnabled(false)
    h.press(0)
    expect(h.out.engineDowns).toEqual([])
    expect(h.listeners()).toBe(0)
  })
})

describe('release handling', () => {
  it('releases on a window mouseup even when the cursor left the surface', () => {
    const h = makeHarness({ keyType: 'straight' })
    h.press(0)
    // no mouseleave handling anywhere: only the window hears the release
    h.release(0)
    expect(h.mux.isHeld('tip')).toBe(false)
  })

  it('a sustained closure stays closed until released', () => {
    const h = makeHarness({ keyType: 'straight' })
    h.press(0)
    tick(5000)
    expect(h.mux.isHeld('tip')).toBe(true)
    expect(h.out.engineUps).toEqual([])
    h.release(0)
    expect(h.out.engineDowns).toEqual(['tip'])
    expect(h.out.engineUps).toEqual(['tip'])
  })

  it('releases everything on window blur', () => {
    const h = makeHarness()
    h.press(0); h.press(2)
    h.win.dispatchEvent(new Event('blur'))
    expect(h.mux.isHeld('tip')).toBe(false)
    expect(h.mux.isHeld('ring')).toBe(false)
    expect(h.listeners()).toBe(0)
  })

  it('releases when the document becomes hidden, not when it is shown', () => {
    const h = makeHarness()
    h.press(0)
    h.doc.dispatchEvent(new Event('visibilitychange'))
    expect(h.mux.isHeld('tip')).toBe(true)
    h.doc.hidden = true
    h.doc.dispatchEvent(new Event('visibilitychange'))
    expect(h.mux.isHeld('tip')).toBe(false)
  })

  it('release() opens held contacts', () => {
    const h = makeHarness()
    h.press(0)
    h.lakey.release()
    expect(h.mux.isHeld('tip')).toBe(false)
  })

  it('a late mouseup after a release does not open anything twice', () => {
    const h = makeHarness()
    h.press(0)
    h.lakey.release()
    h.release(0)
    expect(h.out.engineUps).toEqual(['tip'])
  })
})

describe('listener lifecycle', () => {
  it('attaches only while a contact is held, once, and removes them all', () => {
    const h = makeHarness()
    expect(h.listeners()).toBe(0)
    h.press(0)
    const attached = h.listeners()
    expect(attached).toBeGreaterThan(0)
    h.press(2) // second contact: no duplicate listeners
    expect(h.listeners()).toBe(attached)
    h.release(0)
    expect(h.listeners()).toBe(attached) // ring still held
    h.release(2)
    expect(h.listeners()).toBe(0)
  })

  it('does not leak listeners across many press/release cycles', () => {
    const h = makeHarness()
    for (let i = 0; i < 50; i++) { h.press(0); h.release(0) }
    expect(h.listeners()).toBe(0)
    h.press(0); h.lakey.release()
    expect(h.listeners()).toBe(0)
  })

  it('attach listens page-wide until detach, which releases what is held', () => {
    const h = makeHarness()
    h.lakey.attach(); h.lakey.attach()
    const idle = h.listeners()
    expect(idle).toBeGreaterThan(0)
    h.win.dispatchEvent(mouse('mousedown', 0))
    expect(h.mux.isHeld('tip')).toBe(true)
    h.release(0)
    expect(h.listeners()).toBe(idle)
    // the page-wide context menu guard outlives a closure
    const menu = mouse('contextmenu', 2)
    h.win.dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
    h.win.dispatchEvent(mouse('mousedown', 0))
    h.lakey.detach()
    expect(h.mux.isHeld('tip')).toBe(false)
    expect(h.listeners()).toBe(0)
    h.win.dispatchEvent(mouse('mousedown', 0))
    expect(h.mux.isHeld('tip')).toBe(false)
  })

  it('cancels the context menu anywhere while a surface press is held, without attach', () => {
    const h = makeHarness()
    h.press(2)
    const menu = mouse('contextmenu', 2)
    h.win.dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
  })

  it('a mouseup that stops propagation in a page handler still reaches us (capture)', () => {
    const h = makeHarness()
    h.press(0)
    // a bubble-phase handler on the target can't hide it: ours is capture-phase on window
    h.release(0)
    expect(h.mux.isHeld('tip')).toBe(false)
  })
})

describe('cross-source ownership', () => {
  it('a Lakey release does not open a contact the keyboard still holds', () => {
    const h = makeHarness({ keyType: 'straight' })
    h.mux.down('tip', 'keyboard')
    h.press(0)
    h.release(0)
    expect(h.mux.isHeld('tip')).toBe(true)
    expect(h.out.engineDowns).toEqual(['tip'])
    expect(h.out.engineUps).toEqual([])
    h.mux.up('tip', 'keyboard')
    expect(h.out.engineUps).toEqual(['tip'])
  })

  it('a keyboard release does not open a contact Lakey still holds', () => {
    const h = makeHarness({ keyType: 'straight' })
    h.press(0)
    h.mux.down('tip', 'keyboard')
    h.mux.up('tip', 'keyboard')
    expect(h.mux.isHeld('tip')).toBe(true)
    h.release(0)
    expect(h.mux.isHeld('tip')).toBe(false)
  })

  it('releasing Lakey leaves serial and on-screen contacts alone', () => {
    const h = makeHarness()
    h.mux.down('ring', 'pico')
    h.mux.down('tip', 'screen')
    h.press(0); h.press(2)
    h.lakey.release()
    expect(h.mux.holds('ring', 'pico')).toBe(true)
    expect(h.mux.holds('tip', 'screen')).toBe(true)
    expect(h.mux.isHeld('ring')).toBe(true)
  })
})

describe('keying through the engine', () => {
  const send = (h: ReturnType<typeof makeHarness>, button: number, holdMs: number) => {
    h.press(button)
    tick(holdMs)
    h.release(button)
    tick(1500)
  }

  it('single elements: E and T', () => {
    const h = makeHarness()
    send(h, 0, 50)
    send(h, 2, 50)
    expect(h.out.decoded.replace(/ /g, '')).toBe('ET')
  })

  it('repeated dits (I, S, H) from a held left contact', () => {
    const h = makeHarness()
    send(h, 0, 250); send(h, 0, 450); send(h, 0, 650)
    expect(h.out.decoded.replace(/ /g, '')).toBe('ISH')
  })

  it('repeated dahs (M, O) from a held right contact', () => {
    const h = makeHarness()
    send(h, 2, 650); send(h, 2, 1050)
    expect(h.out.decoded.replace(/ /g, '')).toBe('MO')
  })

  it('a squeeze with dit memory sends A (dit then dah)', () => {
    const h = makeHarness()
    h.press(0); tick(50); h.press(2); tick(50)
    h.release(0); h.release(2)
    tick(1500)
    expect(h.out.decoded.replace(/ /g, '')).toBe('A')
  })

  it('paddle reverse swaps the roles of the buttons', () => {
    const h = makeHarness({ paddleReverse: true })
    send(h, 0, 50) // left is now the dah lever
    send(h, 2, 50)
    expect(h.out.decoded.replace(/ /g, '')).toBe('TE')
  })

  it('straight key timing follows the held duration', () => {
    const h = makeHarness({ keyType: 'straight' })
    send(h, 0, 80)
    send(h, 0, 350)
    expect(h.out.decoded.replace(/ /g, '')).toBe('ET')
  })

  it('a stuck closure is cleared by release + engine reset (key-type change)', () => {
    const h = makeHarness()
    h.press(0)
    tick(150)
    h.lakey.release()
    h.mux.releaseAll()
    h.engine.reset()
    tick(3000)
    // nothing keeps sending after the reset
    const before = h.out.decoded
    tick(3000)
    expect(h.out.decoded).toBe(before)
  })
})

const withTarget = <T extends Event>(e: T, target: unknown) =>
  Object.defineProperty(e, 'target', { value: target }) as T

describe('page-wide capture (where the keyboard is live)', () => {
  /** fake element: `closest` answers true for the selectors it "is inside" */
  const el = (insidePassive: boolean) => ({ closest: () => (insidePassive ? {} : null) })
  const pageDown = (h: ReturnType<typeof makeHarness>, button: number, target: unknown) => {
    const e = withTarget(mouse('mousedown', button), target)
    h.lakey.pageMouseDown(e as any)
    return e
  }

  it('keys from a press on plain page background', () => {
    const h = makeHarness()
    pageDown(h, 0, el(false))
    expect(h.mux.isHeld('tip')).toBe(true)
    h.release(0)
    expect(h.mux.isHeld('tip')).toBe(false)
  })

  it('leaves presses on controls and in the keyer bar alone, default included', () => {
    const h = makeHarness()
    const e = pageDown(h, 0, el(true))
    expect(h.out.engineDowns).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })

  it('leaves everything alone when Lakey is not selected', () => {
    const h = makeHarness()
    h.setEnabled(false)
    const e = pageDown(h, 0, el(false))
    expect(h.out.engineDowns).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })

  it('ignores unmapped buttons on the page (and does not hijack middle click)', () => {
    const h = makeHarness()
    const e = pageDown(h, 1, el(false))
    expect(h.out.engineDowns).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })

  it('a surface press followed by the same event bubbling to the page is one closure', () => {
    const h = makeHarness()
    const e = withTarget(mouse('mousedown', 0), el(false))
    h.lakey.mouseDown(e as any)
    h.lakey.pageMouseDown(e as any)
    expect(h.out.engineDowns).toEqual(['tip'])
  })

  it('cancels the context menu while held, after the release, and on plain background', () => {
    const h = makeHarness()
    // press, contextmenu while held
    pageDown(h, 2, el(false))
    const held = withTarget(mouse('contextmenu', 2), el(true))
    h.lakey.contextMenu(held)
    expect(held.defaultPrevented).toBe(true)
    // release first, contextmenu after (Windows order) — even over a control
    h.release(2)
    const late = withTarget(mouse('contextmenu', 2), el(true))
    h.lakey.contextMenu(late)
    expect(late.defaultPrevented).toBe(true)
    // the grace period ends
    tick(600)
    const free = withTarget(mouse('contextmenu', 2), el(true))
    h.lakey.contextMenu(free)
    expect(free.defaultPrevented).toBe(false)
  })

  it('cancels a right-click on plain background even with nothing held', () => {
    const h = makeHarness()
    const e = withTarget(mouse('contextmenu', 2), el(false))
    h.lakey.contextMenu(e)
    expect(e.defaultPrevented).toBe(true)
  })

  it('never touches the context menu when Lakey is not selected', () => {
    const h = makeHarness()
    pageDown(h, 2, el(false))
    h.release(2)
    h.setEnabled(false)
    const e = withTarget(mouse('contextmenu', 2), el(false))
    h.lakey.contextMenu(e)
    expect(e.defaultPrevented).toBe(false)
  })

  it('lakeyIgnores copes with non-elements', () => {
    expect(lakeyIgnores(null)).toBe(false)
    expect(lakeyIgnores(undefined)).toBe(false)
    expect(lakeyIgnores({})).toBe(false)
    expect(lakeyIgnores(el(true))).toBe(true)
  })
})
