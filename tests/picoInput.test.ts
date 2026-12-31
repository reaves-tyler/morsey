import { describe, expect, it } from 'vitest'
import { createPicoInput, type PicoState, type SerialPortLike } from '../app/utils/keyerInputs/pico'
import { createContactMux } from '../app/utils/contactMux'

/** a port whose stream the test feeds, breaks or replaces */
class FakePort implements SerialPortLike {
  readable: ReadableStream<Uint8Array> | null = null
  closed = 0
  private ctl!: ReadableStreamDefaultController<Uint8Array>
  private fresh() {
    this.readable = new ReadableStream({ start: (c) => { this.ctl = c } })
  }
  async open() { this.fresh() }
  async close() { this.closed++; this.readable = null }
  send(text: string) { this.ctl.enqueue(new TextEncoder().encode(text)) }
  /** the device is gone: the read rejects and there is no new stream */
  unplug() { this.readable = null; this.ctl.error(new Error('The device has been lost.')) }
  /** a recoverable line error: the port offers a fresh stream */
  lineError() { const c = this.ctl; this.fresh(); c.error(new Error('Buffer overrun')) }
  /** an error that leaves the same dead stream in place */
  jam() { this.ctl.error(new Error('jam')) }
}

const settle = () => new Promise(r => setTimeout(r, 5))

function make(port = new FakePort()) {
  const log: string[] = []
  const states: PicoState[] = []
  const mux = createContactMux(c => log.push(`down:${c}`), c => log.push(`up:${c}`))
  const input = createPicoInput({
    down: c => mux.down(c, 'pico'),
    up: c => mux.up(c, 'pico'),
    serial: () => ({ requestPort: async () => port }),
    onState: s => states.push(s)
  })
  return { input, mux, log, port, state: () => states.at(-1) }
}

describe('bridge protocol', () => {
  it('turns contact lines into closures, across split chunks and CRLF', async () => {
    const h = make()
    expect(await h.input.connect()).toBeNull()
    h.port.send('MORSEY_BRIDGE_READY\r\nTIP_D'); h.port.send('OWN\r\nTIP_UP\r\nnoise\r\nRING_DOWN\r\nRING_UP\r\n')
    await settle()
    expect(h.log).toEqual(['down:tip', 'up:tip', 'down:ring', 'up:ring'])
    expect(h.state()).toEqual({ connected: true, ready: true, events: 4 })
  })

  it('reports why it could not connect', async () => {
    const down = () => {}
    const none = createPicoInput({ down, up: down, serial: () => undefined, onState: () => {} })
    expect(await none.connect()).toMatch(/not supported/)
    const refused = createPicoInput({
      down, up: down, onState: () => {},
      serial: () => ({ requestPort: async () => { throw new Error('No port selected by the user.') } })
    })
    expect(await refused.connect()).toBe('No port selected by the user.')
  })
})

describe('losing the bridge', () => {
  it('unplugged mid-press: opens the contact and stops saying connected', async () => {
    const h = make()
    await h.input.connect()
    h.port.send('TIP_DOWN\n'); await settle()
    expect(h.mux.isHeld('tip')).toBe(true)
    h.port.unplug(); await settle()
    expect(h.mux.isHeld('tip')).toBe(false)
    expect(h.state()).toMatchObject({ connected: false, ready: false })
  })

  it('disconnect mid-press opens the contact and closes the port', async () => {
    const h = make()
    await h.input.connect()
    h.port.send('RING_DOWN\n'); await settle()
    h.input.disconnect(); await settle()
    expect(h.mux.isHeld('ring')).toBe(false)
    expect(h.port.closed).toBe(1)
    expect(h.state()!.connected).toBe(false)
  })

  it('a line error releases, then keeps reading the fresh stream', async () => {
    const h = make()
    await h.input.connect()
    h.port.send('TIP_DOWN\n'); await settle()
    h.port.lineError(); await settle()
    expect(h.mux.isHeld('tip')).toBe(false)
    h.port.send('RING_DOWN\n'); await settle()
    expect(h.mux.isHeld('ring')).toBe(true)
    expect(h.state()!.connected).toBe(true)
  })

  it('a dead stream that is never replaced ends the session instead of spinning', async () => {
    const h = make()
    await h.input.connect()
    h.port.jam(); await settle()
    expect(h.state()!.connected).toBe(false)
    expect(h.port.closed).toBe(1)
  })

  it('reconnects after an unplug', async () => {
    const h = make()
    await h.input.connect()
    h.port.unplug(); await settle()
    expect(await h.input.connect()).toBeNull()
    h.port.send('TIP_DOWN\n'); await settle()
    expect(h.mux.isHeld('tip')).toBe(true)
    expect(h.state()).toEqual({ connected: true, ready: false, events: 1 })
  })
})
