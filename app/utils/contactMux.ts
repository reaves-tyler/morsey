import type { Contact } from '~/utils/keyerEngine'
import type { InputMethod } from '~/utils/keyerInputs'

/**
 * Source-aware contact ownership. Several inputs (keyboard, on-screen keys,
 * the USB bridge, a Lakey mouse adapter) can drive the same tip/ring contact.
 * The engine must see one closure when the first source presses and one
 * release when the last source lets go — a release from one source never
 * opens a contact another source still holds, and a repeated press from the
 * same source is not a second closure.
 *
 * Pure: no Vue, no DOM, no clock.
 */

/** every keyer input, plus the on-screen keys */
export type ContactSource = InputMethod | 'screen'

const CONTACTS: Contact[] = ['tip', 'ring']

export interface ContactMux {
  /** `source` closes `contact`; downstream fires only on the 0 → 1 transition */
  down(contact: Contact, source: ContactSource): void
  /** `source` opens `contact`; downstream fires only on the 1 → 0 transition */
  up(contact: Contact, source: ContactSource): void
  /** drop every contact one source holds, or all sources' when omitted */
  releaseAll(source?: ContactSource): void
  isHeld(contact: Contact): boolean
  /** does this source currently hold this contact? */
  holds(contact: Contact, source: ContactSource): boolean
}

export function createContactMux(
  downstreamDown: (contact: Contact) => void,
  downstreamUp: (contact: Contact) => void
): ContactMux {
  const owners: Record<Contact, Set<ContactSource>> = {
    tip: new Set(),
    ring: new Set()
  }

  function down(contact: Contact, source: ContactSource) {
    const set = owners[contact]
    if (set.has(source)) return
    set.add(source)
    if (set.size === 1) downstreamDown(contact)
  }

  function up(contact: Contact, source: ContactSource) {
    const set = owners[contact]
    if (!set.delete(source)) return
    if (set.size === 0) downstreamUp(contact)
  }

  function releaseAll(source?: ContactSource) {
    for (const contact of CONTACTS) {
      const set = owners[contact]
      if (source) {
        up(contact, source)
      } else if (set.size) {
        set.clear()
        downstreamUp(contact)
      }
    }
  }

  return {
    down,
    up,
    releaseAll,
    isHeld: contact => owners[contact].size > 0,
    holds: (contact, source) => owners[contact].has(source)
  }
}
