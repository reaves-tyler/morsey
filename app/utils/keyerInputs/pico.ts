import type { KeyerInput, KeyerInputHost } from './index'

/**
 * Pico key bridge (hardware/pico-bridge) over Web Serial. The bridge is a
 * dumb passthrough: raw contact closures as text lines, no morse. The
 * connection survives page navigation, like a rig staying plugged in.
 */

/** the parts of Web Serial's SerialPort / Serial this uses */
export interface SerialPortLike {
  readonly readable: ReadableStream<Uint8Array> | null
  open(options: { baudRate: number }): Promise<void>
  close(): Promise<void>
}
export interface SerialLike {
  requestPort(): Promise<SerialPortLike>
}

export interface PicoState {
  connected: boolean
  /** the bridge announced itself since we connected */
  ready: boolean
  /** contact lines received */
  events: number
}

export interface PicoInputOptions extends KeyerInputHost {
  serial: () => SerialLike | undefined
  onState: (state: PicoState) => void
}

export interface PicoInput extends KeyerInput {
  /** ask for a port and open it; resolves to an error message, or null */
  connect(): Promise<string | null>
  disconnect(): void
}

export function createPicoInput(opts: PicoInputOptions): PicoInput {
  let port: SerialPortLike | null = null
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let state: PicoState = { connected: false, ready: false, events: 0 }

  function setState(patch: Partial<PicoState>) {
    state = { ...state, ...patch }
    opts.onState(state)
  }

  function release() {
    opts.up('tip')
    opts.up('ring')
  }

  function handleLine(line: string) {
    switch (line) {
      case 'TIP_DOWN': opts.down('tip'); break
      case 'TIP_UP': opts.up('tip'); break
      case 'RING_DOWN': opts.down('ring'); break
      case 'RING_UP': opts.up('ring'); break
      case 'MORSEY_BRIDGE_READY': setState({ ready: true }); return
      default: return // anything else: ignore
    }
    setState({ events: state.events + 1 })
  }

  async function readLoop(own: SerialPortLike) {
    while (port === own && own.readable) {
      const stream = own.readable
      const decoder = new TextDecoder()
      let buffer = ''
      const r = stream.getReader()
      reader = r
      try {
        while (true) {
          const { value, done } = await r.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let nl
          while ((nl = buffer.indexOf('\n')) !== -1) {
            handleLine(buffer.slice(0, nl).trim())
            buffer = buffer.slice(nl + 1)
          }
        }
      } catch {
        // Line error (the port offers a fresh stream) or unplugged (it doesn't)
      } finally {
        r.releaseLock()
        if (reader === r) reader = null
      }
      if (port !== own) return // disconnect() is cleaning up
      release() // whatever broke the stream may have eaten an _UP
      if (own.readable === stream) break
    }
    if (port !== own) return
    port = null
    own.close().catch(() => {})
    setState({ connected: false, ready: false })
  }

  async function connect(): Promise<string | null> {
    const serial = opts.serial()
    if (!serial) {
      return 'Web Serial is not supported in this browser. Use Chrome or Edge, or a Lakey or VBand USB adapter.'
    }
    try {
      const own = await serial.requestPort()
      await own.open({ baudRate: 115200 })
      port = own
      setState({ connected: true, ready: false, events: 0 })
      readLoop(own)
      return null
    } catch (err: any) {
      return err?.message ?? 'Could not open serial port.'
    }
  }

  function disconnect() {
    const own = port
    port = null // stops the read loop from taking another reader
    if (own) {
      // cancel() releases the lock and unblocks read(); close after
      const cancelled = reader ? reader.cancel().catch(() => {}) : Promise.resolve()
      cancelled.then(() => own.close()).catch(() => {})
    }
    release()
    setState({ connected: false, ready: false })
  }

  return { connect, disconnect, release }
}
