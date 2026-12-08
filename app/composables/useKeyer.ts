import { KeyerEngine, type Contact } from '~/utils/keyerEngine'
import type { KeyType, InputMethod } from '~/composables/useProgress'
import { createContactMux, type ContactMux, type ContactSource } from '~/utils/contactMux'
import { createLakeyInput, type LakeyInput, type LakeyMouseEvent } from '~/utils/lakeyInput'

/**
 * Thin adapter between the pure keyer engine (app/utils/keyerEngine.ts —
 * all timing/decode state machines, unit-tested) and the app: it wires the
 * engine's events to Vue refs and the Web Audio sidetone, and feeds it
 * contact closures from the keyboard, the on-screen keys, a Lakey mouse
 * adapter (hardware/lakey) and the USB bridge (hardware/pico-bridge) over
 * Web Serial. A contact-ownership mux (utils/contactMux.ts) sits in front of
 * the engine so one source's release never opens a contact another holds.
 *
 * Everything here is module-level: the keyer bar and the send page share one
 * engine and one serial connection, which survives page navigation like a
 * rig staying plugged in.
 */

// ---- Shared reactive state ---------------------------------------------------

const decoded = ref('')
const currentSymbols = ref('')
const keyed = ref(false) // tone currently on (for UI)
const holdPreview = ref<'' | '.' | '-'>('')
const serialConnected = ref(false)
const adaptiveDitMs = ref(0)
/** live raw contact state — wiring-day LEDs (reacts to every input source) */
const tipActive = ref(false)
const ringActive = ref(false)
/** USB bridge health */
const bridgeReady = ref(false)
const bridgeEvents = ref(0)
/** manual element log for fist analysis (straight key / bug dahs) */
const fistLog = ref<{ el: '.' | '-', dur: number, gap: number }[]>([])

let engine: KeyerEngine | null = null
let keyboardAttached = false
let watchersAttached = false
let mux: ContactMux | null = null
let lakey: LakeyInput | null = null

// Web Serial handles (survive navigation)
let serialPort: any = null
let serialReader: any = null

export function useKeyer() {
  const { progress } = useProgress()
  const audio = useMorseAudio()

  const serialSupported = computed(() =>
    import.meta.client && 'serial' in navigator
  )
  const keyType = computed<KeyType>(() => progress.value.settings.keyType)
  const inputMethod = computed<InputMethod>(() => progress.value.settings.inputMethod)
  const dahThresholdMs = computed(() => {
    const s = progress.value.settings
    const nominal = (1.2 / s.sendWpm) * 1000
    const est = s.adaptiveDit ? (adaptiveDitMs.value || nominal) : nominal
    return Math.round(est * s.dahThresholdUnits)
  })

  function getEngine(): KeyerEngine {
    if (!engine) {
      engine = new KeyerEngine({
        now: () => performance.now(),
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: h => clearTimeout(h as ReturnType<typeof setTimeout>),
        config: () => {
          const s = progress.value.settings
          return {
            // a single lever can't be squeezed, so it keys exactly like iambic A
            keyType: s.keyType === 'single' ? 'iambic-a' : s.keyType,
            paddleReverse: s.paddleReverse,
            sendWpm: s.sendWpm,
            debounceMs: s.debounceMs,
            weight: s.keyerWeight,
            dahThresholdUnits: s.dahThresholdUnits,
            adaptive: s.adaptiveDit,
            letterGapUnits: s.letterGapUnits,
            wordGapUnits: s.wordGapUnits
          }
        },
        onToneStart: () => { keyed.value = true; audio.keyDown() },
        onToneEnd: () => { keyed.value = false; audio.keyUp() },
        onSymbols: s => { currentSymbols.value = s },
        onLetter: (char) => { decoded.value += char },
        onWordGap: () => {
          if (decoded.value && !decoded.value.endsWith(' ')) decoded.value += ' '
        },
        onHoldPreview: p => { holdPreview.value = p },
        onAdaptiveDit: ms => { adaptiveDitMs.value = ms },
        onManualElement: (el, dur, gap) => {
          fistLog.value.push({ el, dur, gap })
          if (fistLog.value.length > 500) fistLog.value.shift()
        }
      })
    }
    return engine
  }

  if (import.meta.client && !watchersAttached) {
    watchersAttached = true
    // Speed changes invalidate the fist calibration; key-type changes hard-stop
    // whatever the previous machine was doing (element in flight, held tone).
    watch(() => progress.value.settings.sendWpm, () => getEngine().resetCalibration())
    watch(keyType, () => { releaseAllContacts(); getEngine().reset() })
    // leaving Lakey mid-closure must not leave its contact held
    watch(inputMethod, m => { if (m !== 'lakey') lakey?.release() })
  }

  // Every source goes through the mux: the engine and the LEDs see one
  // closure per contact however many sources hold it.
  function getMux(): ContactMux {
    if (!mux) {
      mux = createContactMux(
        (c) => {
          if (c === 'tip') tipActive.value = true
          else ringActive.value = true
          getEngine().contactDown(c)
        },
        (c) => {
          if (c === 'tip') tipActive.value = false
          else ringActive.value = false
          getEngine().contactUp(c)
        }
      )
    }
    return mux
  }
  function getLakey(): LakeyInput {
    if (!lakey) {
      lakey = createLakeyInput({
        win: window,
        doc: document,
        down: c => getMux().down(c, 'lakey'),
        up: c => getMux().up(c, 'lakey'),
        enabled: () => progress.value.settings.inputMethod === 'lakey'
      })
    }
    return lakey
  }

  /** open every held contact from every source (engine reset follows) */
  function releaseAllContacts() {
    lakey?.release()
    getMux().releaseAll()
    tipActive.value = false
    ringActive.value = false
  }

  function contactDown(contact: Contact, source: ContactSource = 'screen') {
    getMux().down(contact, source)
  }
  function contactUp(contact: Contact, source: ContactSource = 'screen') {
    getMux().up(contact, source)
  }

  /** a Lakey capture surface's `mousedown` (client only) */
  function lakeyMouseDown(e: LakeyMouseEvent) {
    if (import.meta.client) getLakey().mouseDown(e)
  }
  /** page-wide handlers, attached with the keyboard ones (Send, QSO) */
  function onPageMouseDown(e: MouseEvent) { getLakey().pageMouseDown(e) }
  function onPageContextMenu(e: MouseEvent) { getLakey().contextMenu(e) }

  /** a capture surface unmounting or the panel swapping surfaces */
  function lakeyRelease() {
    lakey?.release()
  }

  function clearFist() {
    fistLog.value = []
  }

  function clear() {
    getEngine().clear()
    decoded.value = ''
  }

  // ---- Keyboard input ----------------------------------------------------------
  // Straight: Space = the key. Other types: "[" / LeftCtrl = tip,
  // "]" / RightCtrl = ring. USB keyers emulating keyboards land here too.

  function keyFor(e: KeyboardEvent): Contact | null {
    if (keyType.value === 'straight') {
      return e.code === 'Space' ? 'tip' : null
    }
    if (e.code === 'BracketLeft' || e.code === 'ControlLeft') return 'tip'
    if (e.code === 'BracketRight' || e.code === 'ControlRight') return 'ring'
    return null
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.repeat) return
    if (e.code === 'Backspace') {
      e.preventDefault()
      clear()
      return
    }
    const contact = keyFor(e)
    if (!contact) return
    e.preventDefault()
    contactDown(contact, 'keyboard')
  }

  function onKeyUp(e: KeyboardEvent) {
    const contact = keyFor(e)
    if (!contact) return
    e.preventDefault()
    contactUp(contact, 'keyboard')
  }

  function attach() {
    if (!import.meta.client || keyboardAttached) return
    keyboardAttached = true
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    // Lakey is live wherever the keyboard is, not just inside a capture surface
    window.addEventListener('mousedown', onPageMouseDown)
    window.addEventListener('contextmenu', onPageContextMenu, true)
  }

  function detach() {
    if (!import.meta.client) return
    keyboardAttached = false
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('mousedown', onPageMouseDown)
    window.removeEventListener('contextmenu', onPageContextMenu, true)
    releaseAllContacts()
    getEngine().reset()
    // Serial stays connected across pages — like a rig staying plugged in
  }

  // ---- Web Serial (USB bridge) --------------------------------------------------
  // The bridge is a dumb passthrough: it reports raw TIP/RING contact
  // closures as text lines and knows nothing about morse.

  function handleSerialLine(line: string) {
    switch (line) {
      case 'TIP_DOWN': bridgeEvents.value++; contactDown('tip', 'serial'); break
      case 'TIP_UP': bridgeEvents.value++; contactUp('tip', 'serial'); break
      case 'RING_DOWN': bridgeEvents.value++; contactDown('ring', 'serial'); break
      case 'RING_UP': bridgeEvents.value++; contactUp('ring', 'serial'); break
      case 'MORSEY_BRIDGE_READY': bridgeReady.value = true; break
      // anything else: ignore
    }
  }

  async function serialReadLoop() {
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      while (serialPort?.readable) {
        serialReader = serialPort.readable.getReader()
        try {
          while (true) {
            const { value, done } = await serialReader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            let nl
            while ((nl = buffer.indexOf('\n')) !== -1) {
              handleSerialLine(buffer.slice(0, nl).trim())
              buffer = buffer.slice(nl + 1)
            }
          }
        } finally {
          serialReader.releaseLock()
          serialReader = null
        }
      }
    } catch {
      // Port gone (unplugged) — a cancel() from disconnectSerial also lands here
    }
  }

  async function connectSerial(): Promise<string | null> {
    if (!serialSupported.value) {
      return 'Web Serial is not supported in this browser. Use Chrome or Edge, or a USB keyer that emulates a keyboard.'
    }
    try {
      serialPort = await (navigator as any).serial.requestPort()
      await serialPort.open({ baudRate: 115200 })
      serialConnected.value = true
      bridgeReady.value = false
      bridgeEvents.value = 0
      serialReadLoop()
      return null
    } catch (err: any) {
      serialPort = null
      return err?.message ?? 'Could not open serial port.'
    }
  }

  function disconnectSerial() {
    if (serialPort) {
      const port = serialPort
      serialPort = null // stop the read loop from re-acquiring a reader
      if (serialReader) {
        // cancel() releases the lock and unblocks read(); close after
        try { serialReader.cancel().catch(() => {}).finally(() => port.close().catch(() => {})) }
        catch { /* reader already gone */ }
      } else {
        try { port.close() } catch { /* already closed */ }
      }
    }
    serialConnected.value = false
    bridgeReady.value = false
    getMux().releaseAll('serial') // an unplugged bridge can't send its TIP_UP
  }

  return {
    decoded,
    currentSymbols,
    keyed,
    holdPreview,
    dahThresholdMs,
    adaptiveDitMs,
    tipActive,
    ringActive,
    bridgeReady,
    bridgeEvents,
    fistLog,
    clearFist,
    serialConnected,
    serialSupported,
    keyType,
    inputMethod,
    lakeyMouseDown,
    lakeyRelease,
    attach,
    detach,
    contactDown,
    contactUp,
    connectSerial,
    disconnectSerial,
    clear
  }
}
