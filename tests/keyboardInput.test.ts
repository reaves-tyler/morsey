import { describe, expect, it } from 'vitest'
import { createKeyboardInput, keyboardContactFor } from '../app/utils/keyerInputs/keyboard'
import { createContactMux } from '../app/utils/contactMux'
import type { EngineKeyType } from '../app/utils/keyerEngine'

function key(type: string, code: string, repeat = false) {
  return Object.assign(new Event(type, { cancelable: true }), { code, repeat })
}

function make(keyType: EngineKeyType = 'iambic-a') {
  const log: string[] = []
  const mux = createContactMux(c => log.push(`down:${c}`), c => log.push(`up:${c}`))
  const win = new EventTarget()
  const input = createKeyboardInput({
    win,
    down: c => mux.down(c, 'keyboard'),
    up: c => mux.up(c, 'keyboard'),
    keyType: () => keyType,
    onClear: () => log.push('clear')
  })
  const send = (type: string, code: string, repeat = false) => {
    const e = key(type, code, repeat)
    win.dispatchEvent(e)
    return e
  }
  return { input, mux, win, log, send }
}

describe('key mapping', () => {
  it('straight keys on Space only', () => {
    expect(keyboardContactFor('Space', 'straight')).toBe('tip')
    expect(keyboardContactFor('BracketLeft', 'straight')).toBeNull()
  })

  it('paddles take the VBand keys: brackets or Ctrl, left = tip', () => {
    for (const t of ['iambic-a', 'iambic-b'] as const) {
      expect(keyboardContactFor('BracketLeft', t)).toBe('tip')
      expect(keyboardContactFor('ControlLeft', t)).toBe('tip')
      expect(keyboardContactFor('BracketRight', t)).toBe('ring')
      expect(keyboardContactFor('ControlRight', t)).toBe('ring')
      expect(keyboardContactFor('Space', t)).toBeNull()
    }
  })
})

describe('listening', () => {
  it('keys only between attach and detach, once however often attached', () => {
    const { input, log, send } = make()
    send('keydown', 'BracketLeft')
    input.attach!(); input.attach!()
    send('keydown', 'BracketLeft'); send('keyup', 'BracketLeft')
    send('keydown', 'Backspace')
    input.detach!()
    send('keydown', 'BracketRight')
    expect(log).toEqual(['down:tip', 'up:tip', 'clear'])
  })

  it('ignores auto-repeat and leaves other keys to the page', () => {
    const { input, log, send } = make()
    input.attach!()
    expect(send('keydown', 'BracketLeft').defaultPrevented).toBe(true)
    send('keydown', 'BracketLeft', true)
    expect(send('keydown', 'KeyA').defaultPrevented).toBe(false)
    expect(log).toEqual(['down:tip'])
  })

  it('opens held contacts when the window loses focus (Ctrl+Tab mid-element)', () => {
    const { input, mux, win, send } = make()
    input.attach!()
    send('keydown', 'ControlLeft')
    win.dispatchEvent(new Event('blur'))
    expect(mux.isHeld('tip')).toBe(false)
  })
})
