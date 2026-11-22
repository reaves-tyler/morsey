import { REVERSE_MORSE } from './morse'

/** Printed for a keyed pattern that matches no character. Not in the ITU map, so it can never equal a target. */
export const UNKNOWN_CHAR = '*'

/**
 * Pure keyer engine — every timing state machine of the sending side, with
 * zero dependencies on Vue, Nuxt, audio, or real clocks. The host injects a
 * clock and timer scheduler and receives events through callbacks, which is
 * what makes the engine deterministic under fake timers in tests.
 *
 * Inputs are raw TIP/RING contact closures (any key is one or two dumb
 * contacts); `keyType` decides what they mean, like an HF rig's keyer menu:
 *
 *  - straight:  tip contact = the key (ring ignored, so mono plugs are safe).
 *               Tone follows the closure; the operator does all timing.
 *               Elements are classified against an adaptive dit length.
 *  - bug:       dit contact streams automatic dits at the keyer speed while
 *               held; dah contact is manual, like a straight key.
 *  - iambic-a:  electronic keyer; squeeze alternates. Releasing everything
 *               stops after the element in progress.
 *  - iambic-b:  as A, plus the Curtis-B memory: a squeeze seen during an
 *               element arms ONE extra opposite element that plays if both
 *               paddles are released before the next decision point.
 *
 * `paddleReverse` swaps the tip/ring roles (standard wiring is tip = dit).
 */

export type Contact = 'tip' | 'ring'
export type Element = '.' | '-'
export type EngineKeyType = 'straight' | 'bug' | 'iambic-a' | 'iambic-b'

export interface KeyerConfig {
  keyType: EngineKeyType
  paddleReverse: boolean
  /** electronic-keyer element speed; also seeds the manual classifier */
  sendWpm: number

  // ---- Feel knobs (all optional — defaults reproduce a standard keyer). ----
  // These mirror what real rigs and keyers expose in their CW menus.

  /** contact debounce for manual keying in ms (straight key, bug dahs) — default 20 */
  debounceMs?: number
  /** dah length as a multiple of the dit, for iambic elements and manual
   *  calibration (rigs call this keyer weight / dot-dash ratio, typically
   *  adjustable 2.8-4.5; standard morse is 3.0) — default 3 */
  weight?: number
  /** manual classification boundary in dit-units: a press held at least this
   *  many dits is a dah (midpoint of 1u and 3u = 2.0) — default 2 */
  dahThresholdUnits?: number
  /** calibrate the manual dit estimate toward the operator's fist — default true */
  adaptive?: boolean
  /** decoder patience: silence (in dit-units) before committing a letter —
   *  default 4 (nominal spacing is 3; the margin absorbs a human fist) */
  letterGapUnits?: number
  /** silence (in dit-units) before a word boundary — default 8 (nominal 7) */
  wordGapUnits?: number
}

/** Resolved feel defaults — a standard keyer. */
export const FEEL_DEFAULTS = {
  debounceMs: 20,
  weight: 3,
  dahThresholdUnits: 2,
  adaptive: true,
  letterGapUnits: 4,
  wordGapUnits: 8
} as const

/** Per-dit-unit floor so decoder gaps never get twitchy at high keyer speeds:
 *  at the default 4u/8u this reproduces the original 450 ms / 1.2 s floors. */
const LETTER_GAP_FLOOR_PER_UNIT = 112.5
const WORD_GAP_FLOOR_PER_UNIT = 150

export interface KeyerEngineHost {
  /** monotonic-enough clock in ms */
  now(): number
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  /** live config, read at every decision point */
  config(): KeyerConfig
  /** sidetone on/off */
  onToneStart(): void
  onToneEnd(): void
  /** in-progress symbol buffer changed (e.g. ".-") */
  onSymbols(symbols: string): void
  /** a full letter sat unfinished long enough and was committed */
  onLetter(char: string): void
  /** enough silence passed to count as a word boundary */
  onWordGap(): void
  /** live dit/dah preview while a manual contact is held ('' when released) */
  onHoldPreview(preview: '' | Element): void
  /** adaptive dit estimate moved (ms); fires with 0 on recalibration */
  onAdaptiveDit(ms: number): void
  /**
   * A manually-timed element completed (straight key, bug dahs) — for fist
   * analysis. `gapBeforeMs` is silence since the previous manual element,
   * or -1 for the first element of a run.
   */
  onManualElement?(el: Element, durMs: number, gapBeforeMs: number): void
}

/** Adaptive dit estimate is clamped to this range (ms). */
export const MIN_DIT_MS = 40
export const MAX_DIT_MS = 300

/** A paddle re-closing this soon after its own element began is contact
 *  bounce, not a request for a second element. */
const REPRESS_GUARD_MS = 10

const opposite = (el: Element): Element => (el === '.' ? '-' : '.')

export class KeyerEngine {
  private host: KeyerEngineHost

  private symbols = ''
  private letterTimer: unknown = null
  private wordTimer: unknown = null

  // manual keying (straight key; the dah lever of a bug)
  private manualDown = false
  private pressStart = 0
  private previewTimer: unknown = null
  private adaptiveDit = 0
  private lastManualEnd = 0

  // electronic keyer (iambic A/B)
  private ditHeld = false
  private dahHeld = false
  private phase: 'idle' | 'tone' | 'gap' = 'idle'
  private currentEl: Element = '.'
  private lastEl: Element = '-'
  private memoryEl: Element | null = null
  private elementTimer: unknown = null
  /** dit/dah memory: a paddle pressed while the keyer is busy is remembered
   *  until that element is sent, even if it was released again first */
  private ditLatch = false
  private dahLatch = false
  /** nominal (not timer-observed) start of the element in progress */
  private elementStart = 0
  /** absolute end of the tone or space in progress — each state is timed
   *  from the previous deadline, so a late timer never pushes the next one */
  private deadline = 0
  /** when the last machine-timed tone ended; letter/word silence counts from here */
  private toneEndAt = 0

  // bug auto-dit stream
  private bugHeld = false

  constructor(host: KeyerEngineHost) {
    this.host = host
  }

  // ---- Timing helpers --------------------------------------------------------

  /** Feel knob accessor with defaults. */
  private feel<K extends keyof typeof FEEL_DEFAULTS>(key: K): number | boolean {
    return this.host.config()[key] ?? FEEL_DEFAULTS[key]
  }

  /** Nominal dit length at the configured keyer speed. */
  ditMs(): number {
    return (1.2 / this.host.config().sendWpm) * 1000
  }

  /** Dah length: dit × weight (standard 3, rigs offer ~2.8-4.5). */
  dahMs(): number {
    return this.ditMs() * (this.feel('weight') as number)
  }

  /** Manual classifier's current dit estimate (adaptive when enabled, else nominal). */
  estDit(): number {
    if (!this.feel('adaptive')) return this.ditMs()
    return this.adaptiveDit || this.ditMs()
  }

  /** A manual press at or above this duration is a dah. */
  dahThresholdMs(): number {
    return Math.round(this.estDit() * (this.feel('dahThresholdUnits') as number))
  }

  /** Forget the operator calibration (call when sendWpm changes). */
  resetCalibration() {
    this.adaptiveDit = 0
    this.host.onAdaptiveDit(0)
  }

  // ---- Symbol buffer / decode --------------------------------------------------

  private pushSymbol(el: Element) {
    this.symbols += el
    this.host.onSymbols(this.symbols)
  }

  private clearGapTimers() {
    if (this.letterTimer) this.host.clearTimer(this.letterTimer)
    if (this.wordTimer) this.host.clearTimer(this.wordTimer)
    this.letterTimer = null
    this.wordTimer = null
  }

  private scheduleGapTimers() {
    this.clearGapTimers()
    const u = this.estDit()
    // Decoder patience: nominal spacing is 3u between letters and 7u between
    // words, but a human fist pauses between elements too. The per-unit floor
    // keeps gaps humane at high keyer speeds (defaults: 4u/450ms, 8u/1.2s).
    const letterUnits = this.feel('letterGapUnits') as number
    const wordUnits = this.feel('wordGapUnits') as number
    this.letterTimer = this.host.setTimer(
      () => this.finalizeLetter(),
      Math.max(u * letterUnits, letterUnits * LETTER_GAP_FLOOR_PER_UNIT)
    )
    this.wordTimer = this.host.setTimer(
      () => this.host.onWordGap(),
      Math.max(u * wordUnits, wordUnits * WORD_GAP_FLOOR_PER_UNIT)
    )
  }

  /**
   * Gap timers after a machine-timed element (iambic, bug dits). The dit is
   * exactly the keyer speed, so the decoder's patience is too: the letter
   * commits `letterGapUnits` dits after the tone ended and the space follows
   * at `wordGapUnits`, with no millisecond floor — at any speed the operator
   * may start the next letter the same number of dits after the last one.
   * (Manual keying keeps `scheduleGapTimers`: its dit is only an estimate.)
   */
  private scheduleMachineGapTimers() {
    this.clearGapTimers()
    const u = this.ditMs()
    const now = this.host.now()
    const at = (units: number) => Math.max(0, this.toneEndAt + units * u - now)
    this.letterTimer = this.host.setTimer(
      () => this.finalizeLetter(),
      at(this.feel('letterGapUnits') as number)
    )
    this.wordTimer = this.host.setTimer(
      () => this.host.onWordGap(),
      at(this.feel('wordGapUnits') as number)
    )
  }

  private finalizeLetter() {
    if (!this.symbols) return
    // Unknown patterns print as '*' (same convention as the stream decoder).
    // Never '?': that is a real character (..--..) and a botched pattern would
    // grade as a correct question mark on the send/QSO pages.
    const char = REVERSE_MORSE[this.symbols] ?? UNKNOWN_CHAR
    this.symbols = ''
    this.host.onSymbols('')
    this.host.onLetter(char)
  }

  // ---- Contact routing -----------------------------------------------------------

  private roleOf(contact: Contact): 'key' | 'dit' | 'dah' | null {
    const cfg = this.host.config()
    if (cfg.keyType === 'straight') {
      // Tip only: a mono plug permanently shorts ring to sleeve, which would
      // otherwise read as a stuck contact. Sideswipers wire both arms to tip.
      return contact === 'tip' ? 'key' : null
    }
    const isDit = (contact === 'tip') !== cfg.paddleReverse
    return isDit ? 'dit' : 'dah'
  }

  contactDown(contact: Contact) {
    const cfg = this.host.config()
    const role = this.roleOf(contact)
    if (!role) return
    if (role === 'key') return this.manualDownHandler()
    if (cfg.keyType === 'bug') {
      if (role === 'dit') {
        this.bugHeld = true
        if (this.phase === 'idle') this.startBugDit()
      } else {
        this.manualDownHandler() // bug dahs are manual
      }
      return
    }
    // iambic
    const el: Element = role === 'dit' ? '.' : '-'
    const wasHeld = el === '.' ? this.ditHeld : this.dahHeld
    if (el === '.') this.ditHeld = true
    else this.dahHeld = true
    if (this.phase === 'idle') {
      const first = this.chooseElement()
      if (first) this.startElement(first, this.host.now())
      return
    }
    // Dit/dah memory (both iambic modes): a fresh press while the keyer is
    // busy is owed one element, even if the paddle is released before the
    // current element and its space finish. A re-press of the paddle whose
    // element only just began is contact bounce, not a second element.
    const bounce = this.phase === 'tone' && this.currentEl === el
      && this.host.now() - this.elementStart < REPRESS_GUARD_MS
    if (!wasHeld && !bounce) {
      if (el === '.') this.ditLatch = true
      else this.dahLatch = true
    }
    if (cfg.keyType === 'iambic-b' && this.ditHeld && this.dahHeld) {
      // Curtis-B: a squeeze during an element arms one extra opposite element
      this.memoryEl = opposite(this.currentEl)
    }
  }

  contactUp(contact: Contact) {
    const cfg = this.host.config()
    const role = this.roleOf(contact)
    if (!role) return
    if (role === 'key') return this.manualUpHandler()
    if (cfg.keyType === 'bug') {
      if (role === 'dit') this.bugHeld = false
      else this.manualUpHandler()
      return
    }
    if (role === 'dit') this.ditHeld = false
    else this.dahHeld = false
  }

  // ---- Manual keying ---------------------------------------------------------

  private manualDownHandler() {
    if (this.manualDown) return
    this.manualDown = true
    this.clearGapTimers() // never commit a letter while the key is down
    this.pressStart = this.host.now()
    this.host.onToneStart()
    // Live preview: a press starts as a dit and becomes a dah the moment the
    // hold crosses the threshold, so the operator can see the boundary.
    this.host.onHoldPreview('.')
    this.previewTimer = this.host.setTimer(() => {
      if (this.manualDown) this.host.onHoldPreview('-')
    }, this.dahThresholdMs())
  }

  private manualUpHandler() {
    if (!this.manualDown) return
    this.manualDown = false
    this.host.onToneEnd()
    if (this.previewTimer) this.host.clearTimer(this.previewTimer)
    this.previewTimer = null
    this.host.onHoldPreview('')
    const dur = this.host.now() - this.pressStart
    if (dur < (this.feel('debounceMs') as number)) {
      // Contact bounce — ignore, but keep waiting on the pending symbols
      this.scheduleGapTimers()
      return
    }
    const est = this.estDit()
    const isDit = dur < est * (this.feel('dahThresholdUnits') as number)
    this.pushSymbol(isDit ? '.' : '-')
    const gapBefore = this.lastManualEnd > 0 ? this.pressStart - this.lastManualEnd : -1
    this.lastManualEnd = this.host.now()
    this.host.onManualElement?.(isDit ? '.' : '-', dur, gapBefore)
    if (this.feel('adaptive')) {
      // Calibrate toward this press: a dit implies its own length, a dah
      // implies dur/weight. Blend 30% per press, clamped to sane bounds.
      const implied = isDit ? dur : dur / (this.feel('weight') as number)
      this.adaptiveDit = Math.min(MAX_DIT_MS, Math.max(MIN_DIT_MS, est * 0.7 + implied * 0.3))
      this.host.onAdaptiveDit(this.adaptiveDit)
    }
    this.scheduleGapTimers()
  }

  // ---- Electronic keyer (iambic A/B) ----------------------------------------

  /** Decided only at the end of the inter-element space (or from idle). A
   *  paddle counts if it is held now or was latched while the keyer was busy;
   *  with both wanted the opposite of the last element goes first, and the
   *  other stays owed for the turn after. */
  private chooseElement(): Element | null {
    const dit = this.ditHeld || this.ditLatch
    const dah = this.dahHeld || this.dahLatch
    if (dit && dah) return opposite(this.lastEl)
    if (dit) return '.'
    if (dah) return '-'
    if (this.host.config().keyType === 'iambic-b' && this.memoryEl) {
      const el = this.memoryEl
      this.memoryEl = null
      return el
    }
    return null
  }

  /** Where the next state starts: the previous deadline, so timer lateness
   *  does not accumulate — unless the timer was more than a dit late (a
   *  stalled tab), where catching up would squash the element. */
  private anchor(): number {
    const now = this.host.now()
    return now - this.deadline > this.ditMs() ? now : this.deadline
  }

  private startElement(el: Element, at: number) {
    // This element pays off its own memory
    if (el === '.') this.ditLatch = false
    else this.dahLatch = false
    // Curtis-B latch: a squeeze held as this element begins arms one opposite
    // element, so releasing both mid-element still completes the alternation.
    // (contactDown re-arms it if the squeeze starts mid-element instead.)
    this.memoryEl = this.host.config().keyType === 'iambic-b' && this.ditHeld && this.dahHeld
      ? opposite(el)
      : null
    this.currentEl = el
    this.lastEl = el
    this.phase = 'tone'
    this.clearGapTimers()
    this.host.onToneStart()
    this.elementStart = at
    this.deadline = at + (el === '.' ? this.ditMs() : this.dahMs())
    this.elementTimer = this.host.setTimer(() => this.endElement(), Math.max(0, this.deadline - this.host.now()))
  }

  private endElement() {
    this.host.onToneEnd()
    this.pushSymbol(this.currentEl)
    this.phase = 'gap'
    this.toneEndAt = this.anchor()
    this.deadline = this.toneEndAt + this.ditMs()
    this.elementTimer = this.host.setTimer(() => this.endGap(), Math.max(0, this.deadline - this.host.now()))
  }

  private endGap() {
    this.elementTimer = null
    const next = this.chooseElement()
    if (next) {
      this.startElement(next, this.anchor())
    } else {
      this.phase = 'idle'
      this.scheduleMachineGapTimers()
    }
  }

  // ---- Bug auto-dit stream ------------------------------------------------------

  private startBugDit() {
    this.phase = 'tone'
    this.clearGapTimers()
    this.host.onToneStart()
    this.elementTimer = this.host.setTimer(() => {
      this.host.onToneEnd()
      this.pushSymbol('.')
      this.phase = 'gap'
      this.toneEndAt = this.host.now()
      this.elementTimer = this.host.setTimer(() => {
        this.elementTimer = null
        if (this.bugHeld) {
          this.startBugDit()
        } else {
          this.phase = 'idle'
          this.scheduleMachineGapTimers()
        }
      }, this.ditMs())
    }, this.ditMs())
  }

  // ---- Housekeeping ----------------------------------------------------------------

  /** Clear the in-progress symbol buffer and pending letter/word timers. */
  clear() {
    this.symbols = ''
    this.host.onSymbols('')
    this.clearGapTimers()
  }

  /** Hard stop: release everything, silence the tone, drop all timers. */
  reset() {
    if (this.elementTimer) this.host.clearTimer(this.elementTimer)
    if (this.previewTimer) this.host.clearTimer(this.previewTimer)
    this.elementTimer = null
    this.previewTimer = null
    this.clearGapTimers()
    if (this.manualDown || this.phase === 'tone') this.host.onToneEnd()
    this.host.onHoldPreview('')
    this.manualDown = false
    this.lastManualEnd = 0
    this.ditHeld = false
    this.dahHeld = false
    this.bugHeld = false
    this.memoryEl = null
    this.ditLatch = false
    this.dahLatch = false
    this.phase = 'idle'
    this.symbols = ''
    this.host.onSymbols('')
  }
}
