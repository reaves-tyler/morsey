import type { Contact, EngineKeyType } from '~/utils/keyerEngine'
import type { KeyerInput, KeyerInputHost } from './index'

/**
 * Keyboard keying, and every USB keyer that emulates a keyboard (VBand
 * adapters). Straight: Space = the key. Other types: "[" / LeftCtrl = tip,
 * "]" / RightCtrl = ring. Backspace clears the copy.
 */
export interface KeyboardInputOptions extends KeyerInputHost {
  win: EventTarget
  keyType: () => EngineKeyType
  onClear: () => void
}

export function keyboardContactFor(code: string, keyType: EngineKeyType): Contact | null {
  if (keyType === 'straight') return code === 'Space' ? 'tip' : null
  if (code === 'BracketLeft' || code === 'ControlLeft') return 'tip'
  if (code === 'BracketRight' || code === 'ControlRight') return 'ring'
  return null
}

export function createKeyboardInput(opts: KeyboardInputOptions): KeyerInput {
  let attached = false

  function onKeyDown(ev: Event) {
    const e = ev as KeyboardEvent
    if (e.repeat) return
    if (e.code === 'Backspace') {
      e.preventDefault()
      opts.onClear()
      return
    }
    const contact = keyboardContactFor(e.code, opts.keyType())
    if (!contact) return
    e.preventDefault()
    opts.down(contact)
  }

  function onKeyUp(ev: Event) {
    const e = ev as KeyboardEvent
    const contact = keyboardContactFor(e.code, opts.keyType())
    if (!contact) return
    e.preventDefault()
    opts.up(contact)
  }

  function release() {
    opts.up('tip')
    opts.up('ring')
  }

  return {
    attach() {
      if (attached) return
      attached = true
      opts.win.addEventListener('keydown', onKeyDown)
      opts.win.addEventListener('keyup', onKeyUp)
      opts.win.addEventListener('blur', release) // the keyup goes to the other window
    },
    detach() {
      attached = false
      opts.win.removeEventListener('keydown', onKeyDown)
      opts.win.removeEventListener('keyup', onKeyUp)
      opts.win.removeEventListener('blur', release)
    },
    release
  }
}
