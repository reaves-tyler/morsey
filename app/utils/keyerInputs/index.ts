import type { Contact } from '~/utils/keyerEngine'

/**
 * Keyer inputs: the ways a key's raw tip/ring contacts reach the keyer.
 *
 * An input only reports contact closures. What they mean (key type, reverse,
 * timing, decoding) belongs to the engine, and who holds a contact when two
 * inputs press it belongs to the mux (utils/contactMux.ts) — so an adapter
 * never needs to know about morse or about the other adapters.
 *
 * Adding one:
 *  1. add its entry to KEYER_INPUTS below. The id is persisted in users'
 *     settings and backups, so name the device, and never rename it.
 *  2. write utils/keyerInputs/<id>.ts returning a KeyerInput. Take browser
 *     objects as options so it runs under node, and test it there.
 *  3. create it in `getInputs()` in composables/useKeyer.ts.
 *  4. write components/keyer/<Name>Panel.vue and add it to PANELS in
 *     components/KeyerBar.vue.
 * Steps 3 and 4 are `Record<InputMethod, …>`, so typecheck fails until they
 * are done. The engine, the mux and the pages need no change.
 */
export interface KeyerInputInfo {
  id: string
  /** selector button in the keyer bar panel */
  label: string
  /** one line under it: how someone recognises that this is what they own */
  detail: string
  /** status pill in the collapsed strip */
  pill: string
}

export const KEYER_INPUTS = [
  { id: 'keyboard', label: 'Keyboard', detail: 'Or a VBand-style USB adapter', pill: 'Keyboard' },
  { id: 'lakey', label: 'Lakey adapter', detail: 'USB dongle that acts as a mouse', pill: 'Lakey' },
  { id: 'pico', label: 'Pico bridge', detail: 'DIY Raspberry Pi Pico over USB serial', pill: 'Pico' }
] as const satisfies readonly KeyerInputInfo[]

export type InputMethod = (typeof KEYER_INPUTS)[number]['id']

export function isInputMethod(v: unknown): v is InputMethod {
  return KEYER_INPUTS.some(i => i.id === v)
}

/** Where an input delivers its closures (bound to its own mux source). */
export interface KeyerInputHost {
  down(contact: Contact): void
  up(contact: Contact): void
}

export interface KeyerInput {
  /** a page that wants keying (Send, QSO) is showing: listen page-wide */
  attach?(): void
  detach?(): void
  /**
   * Open every contact this input holds. The host calls it on key-type
   * change, method change and page leave. The input must also call it itself
   * whenever it could miss a release — unplugged, window blurred — because
   * the mux keeps a contact closed until every owner has let go.
   */
  release(): void
}
