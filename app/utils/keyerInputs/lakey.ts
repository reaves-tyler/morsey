import type { Contact } from '~/utils/keyerEngine'
import type { KeyerInput, KeyerInputHost } from './index'

/**
 * Lakey-compatible USB Morse adapters (e.g. the HAM CWUSB in Lakey mode)
 * present themselves as a plain USB mouse: left contact = left button,
 * right contact = right button. This turns mouse events into raw tip/ring
 * contact closures for the shared keyer — nothing here knows about timing;
 * the engine owns repetition, memory and decoding.
 *
 * Closures are accepted from a capture surface (it forwards its `mousedown`
 * to `mouseDown`) and, between `attach` and `detach`, from any page background
 * (`pageMouseDown`, which leaves real controls alone). Releases are listened
 * for on the window so a button let go after the cursor left the surface
 * still opens the contact; those listeners exist only while a contact is held. Pure and injectable (EventTargets passed in), so it runs
 * under node in tests.
 */

/** mouse `button` → contact: 0 (left) = tip, 2 (right) = ring, others ignored */
export function lakeyContactFor(button: number): Contact | null {
  if (button === 0) return 'tip'
  if (button === 2) return 'ring'
  return null
}

export interface LakeyMouseEvent {
  button: number
  preventDefault(): void
  target?: unknown
}

/** controls that must keep their ordinary mouse behaviour */
const PASSIVE_SELECTOR =
  'button, a[href], input, select, textarea, summary, label, [role="button"], [role="slider"], [role="tab"], [role="switch"], [role="menuitem"], [contenteditable="true"], [data-lakey-ignore]'

/**
 * Page-wide Lakey (on pages where the keyboard is also live) must not eat
 * ordinary clicks: a press on a real control, or anywhere inside an element
 * marked `data-lakey-ignore` (the keyer bar), is left alone. Capture
 * surfaces call `mouseDown` directly and are not subject to this.
 */
export function lakeyIgnores(target: unknown): boolean {
  const t = target as { closest?: (s: string) => unknown } | null | undefined
  return !!t && typeof t.closest === 'function' && !!t.closest(PASSIVE_SELECTOR)
}

export interface LakeyInputOptions extends KeyerInputHost {
  win: EventTarget
  doc: EventTarget & { hidden?: boolean }
  /** is Lakey the selected input method right now? */
  enabled: () => boolean
}

export interface LakeyInput extends KeyerInput {
  attach(): void
  detach(): void
  /** a capture surface's `mousedown` — always accepted while enabled */
  mouseDown(e: LakeyMouseEvent): void
  /** a page-level `mousedown`: as `mouseDown`, but leaves real controls alone */
  pageMouseDown(e: LakeyMouseEvent): void
  /**
   * a page-level `contextmenu`: cancelled while Lakey is on and the event is
   * where a press would key, while a contact is held, or just after a ring
   * release (some platforms raise it after the button comes up)
   */
  contextMenu(e: { preventDefault(): void, target?: unknown }): void
}

/** how long after a ring release a `contextmenu` is still ours to cancel */
const RING_GRACE_MS = 500

export function createLakeyInput(opts: LakeyInputOptions): LakeyInput {
  const held = new Set<Contact>()
  let lastRingUp = -Infinity
  let listening = false
  let pageWide = false

  function onMouseUp(e: Event) {
    const contact = lakeyContactFor((e as MouseEvent).button)
    if (!contact || !held.has(contact)) return
    held.delete(contact)
    if (contact === 'ring') lastRingUp = Date.now()
    opts.up(contact)
    if (!held.size) unlisten()
  }
  function onBlur() { release() }
  function onVisibility() { if (opts.doc.hidden) release() }

  const onContextMenu = (e: Event) => contextMenu(e)
  const onPageMouseDown = (e: Event) => pageMouseDown(e as MouseEvent)

  /** follow the closures in progress, wherever the cursor is */
  function listen() {
    if (listening) return
    listening = true
    // capture phase: a page handler that stops propagation can't strand a contact
    opts.win.addEventListener('mouseup', onMouseUp, true)
    if (!pageWide) opts.win.addEventListener('contextmenu', onContextMenu, true)
    opts.win.addEventListener('blur', onBlur)
    opts.doc.addEventListener('visibilitychange', onVisibility)
  }
  function unlisten() {
    if (!listening) return
    listening = false
    opts.win.removeEventListener('mouseup', onMouseUp, true)
    if (!pageWide) opts.win.removeEventListener('contextmenu', onContextMenu, true)
    opts.win.removeEventListener('blur', onBlur)
    opts.doc.removeEventListener('visibilitychange', onVisibility)
  }

  function attach() {
    if (pageWide) return
    release() // `listening` and `pageWide` share the contextmenu listener
    pageWide = true
    opts.win.addEventListener('mousedown', onPageMouseDown)
    opts.win.addEventListener('contextmenu', onContextMenu, true)
  }
  function detach() {
    if (!pageWide) return
    release()
    pageWide = false
    opts.win.removeEventListener('mousedown', onPageMouseDown)
    opts.win.removeEventListener('contextmenu', onContextMenu, true)
  }

  function mouseDown(e: LakeyMouseEvent) {
    // Inside the surface the adapter owns the mouse: no focus change, text
    // selection, drag or middle-click autoscroll.
    e.preventDefault()
    const contact = lakeyContactFor(e.button)
    if (!contact || !opts.enabled()) return
    if (held.has(contact)) return
    held.add(contact)
    listen()
    opts.down(contact)
  }

  function pageMouseDown(e: LakeyMouseEvent) {
    // unmapped buttons (middle, back, forward) keep their page behaviour here
    if (lakeyContactFor(e.button) === null) return
    if (!opts.enabled() || lakeyIgnores(e.target)) return
    mouseDown(e)
  }

  // The right contact raises `contextmenu` with its press (Linux, macOS) or
  // after its release (Windows); a paddle closure is so short that by then
  // nothing may be held. So: cancel it anywhere a press would have keyed,
  // while held, and for a grace period after a ring release.
  function contextMenu(e: { preventDefault(): void, target?: unknown }) {
    if (!opts.enabled()) return
    const recentRing = Date.now() - lastRingUp < RING_GRACE_MS
    if (held.size || recentRing || !lakeyIgnores(e.target)) e.preventDefault()
  }

  function release() {
    const contacts = [...held]
    held.clear()
    unlisten()
    if (contacts.includes('ring')) lastRingUp = Date.now()
    for (const c of contacts) opts.up(c)
  }

  return { attach, detach, mouseDown, pageMouseDown, contextMenu, release }
}
