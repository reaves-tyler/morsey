import { KeyerEngine, type Contact } from '~/utils/keyerEngine'
import type { KeyType } from '~/composables/useProgress'
import { createContactMux, type ContactMux, type ContactSource } from '~/utils/contactMux'
import type { InputMethod, KeyerInput, KeyerInputHost } from '~/utils/keyerInputs'
import { createKeyboardInput } from '~/utils/keyerInputs/keyboard'
import { createLakeyInput, type LakeyInput, type LakeyMouseEvent } from '~/utils/keyerInputs/lakey'
import { createPicoInput, type PicoInput } from '~/utils/keyerInputs/pico'

/**
 * Thin adapter between the pure keyer engine (app/utils/keyerEngine.ts —
 * all timing/decode state machines, unit-tested) and the app: it wires the
 * engine's events to Vue refs and the Web Audio sidetone, and feeds it
 * contact closures from the on-screen keys and the keyer inputs — keyboard,
 * Lakey, USB bridge (utils/keyerInputs, which says how to add another). A
 * contact-ownership mux (utils/contactMux.ts) sits in front of the engine so
 * one source's release never opens a contact another holds.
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
/** manual element log for fist analysis (straight key) */
const fistLog = ref<{ el: '.' | '-', dur: number, gap: number }[]>([])

let engine: KeyerEngine | null = null
let watchersAttached = false
let mux: ContactMux | null = null
let inputs: KeyerInputs | null = null

/** every input method has an adapter; Lakey and the bridge add their own controls */
type KeyerInputs = Record<InputMethod, KeyerInput> & { lakey: LakeyInput, pico: PicoInput }

export function useKeyer() {
  const { progress } = useProgress()
  const audio = useMorseAudio()

  const serialSupported = computed(() =>
    import.meta.client && 'serial' in navigator
  )
  const keyType = computed<KeyType>(() => progress.value.settings.keyType)
  const inputMethod = computed<InputMethod>(() => progress.value.settings.inputMethod)
  /** inputs that hold a connection, and whether it is up; the rest can't know */
  const links = computed<Partial<Record<InputMethod, boolean>>>(() => ({ pico: serialConnected.value }))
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
            keyType: s.keyType,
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
    // an input that only listens while selected must not leave a contact held
    watch(inputMethod, (_, prev) => inputs?.[prev].release())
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
  function getInputs(): KeyerInputs {
    if (!inputs) {
      const feed = (source: InputMethod): KeyerInputHost => ({
        down: c => getMux().down(c, source),
        up: c => getMux().up(c, source)
      })
      inputs = {
        keyboard: createKeyboardInput({
          ...feed('keyboard'),
          win: window,
          keyType: () => progress.value.settings.keyType,
          onClear: clear
        }),
        // a mouse has ordinary work to do, so Lakey only listens while selected
        lakey: createLakeyInput({
          ...feed('lakey'),
          win: window,
          doc: document,
          enabled: () => progress.value.settings.inputMethod === 'lakey'
        }),
        pico: createPicoInput({
          ...feed('pico'),
          serial: () => (navigator as any).serial,
          onState: (s) => {
            serialConnected.value = s.connected
            bridgeReady.value = s.ready
            bridgeEvents.value = s.events
          }
        })
      }
    }
    return inputs
  }

  /** open every held contact from every source (engine reset follows) */
  function releaseAllContacts() {
    for (const input of Object.values(getInputs())) input.release()
    getMux().releaseAll()
  }

  /** the on-screen keys */
  function contactDown(contact: Contact) {
    getMux().down(contact, 'screen')
  }
  function contactUp(contact: Contact) {
    getMux().up(contact, 'screen')
  }

  /** a Lakey capture surface's `mousedown` (client only) */
  function lakeyMouseDown(e: LakeyMouseEvent) {
    getInputs().lakey.mouseDown(e)
  }
  /** a capture surface unmounting or the panel swapping surfaces */
  function lakeyRelease() {
    inputs?.lakey.release()
  }

  function clearFist() {
    fistLog.value = []
  }

  function clear() {
    getEngine().clear()
    decoded.value = ''
  }

  /** a page that wants keying is showing: inputs that listen page-wide start */
  function attach() {
    if (!import.meta.client) return
    for (const input of Object.values(getInputs())) input.attach?.()
  }

  function detach() {
    if (!import.meta.client) return
    for (const input of Object.values(getInputs())) input.detach?.()
    releaseAllContacts()
    getEngine().reset()
    // The bridge stays connected across pages — like a rig staying plugged in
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
    links,
    lakeyMouseDown,
    lakeyRelease,
    attach,
    detach,
    contactDown,
    contactUp,
    connectSerial: () => getInputs().pico.connect(),
    disconnectSerial: () => getInputs().pico.disconnect(),
    clear
  }
}
