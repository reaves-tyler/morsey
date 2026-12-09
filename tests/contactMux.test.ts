import { describe, expect, it } from 'vitest'
import { createContactMux } from '../app/utils/contactMux'

function make() {
  const log: string[] = []
  const mux = createContactMux(c => log.push(`down:${c}`), c => log.push(`up:${c}`))
  return { mux, log }
}

describe('contact mux ownership', () => {
  it('fires downstream once per closure and once per release', () => {
    const { mux, log } = make()
    mux.down('tip', 'keyboard')
    mux.up('tip', 'keyboard')
    expect(log).toEqual(['down:tip', 'up:tip'])
  })

  it('ignores a duplicate press from the same source', () => {
    const { mux, log } = make()
    mux.down('tip', 'lakey')
    mux.down('tip', 'lakey')
    mux.up('tip', 'lakey')
    expect(log).toEqual(['down:tip', 'up:tip'])
  })

  it('ignores a release from a source that does not hold the contact', () => {
    const { mux, log } = make()
    mux.up('ring', 'screen') // e.g. pointerleave on a key that was never pressed
    expect(log).toEqual([])
    mux.down('ring', 'keyboard')
    mux.up('ring', 'screen')
    expect(mux.isHeld('ring')).toBe(true)
    expect(log).toEqual(['down:ring'])
  })

  it('keeps a contact closed until its last owner lets go', () => {
    const { mux, log } = make()
    mux.down('tip', 'keyboard')
    mux.down('tip', 'lakey')
    mux.up('tip', 'lakey')
    expect(mux.isHeld('tip')).toBe(true)
    expect(log).toEqual(['down:tip'])
    mux.up('tip', 'keyboard')
    expect(mux.isHeld('tip')).toBe(false)
    expect(log).toEqual(['down:tip', 'up:tip'])
  })

  it('tracks tip and ring independently', () => {
    const { mux, log } = make()
    mux.down('tip', 'lakey')
    mux.down('ring', 'lakey')
    mux.up('tip', 'lakey')
    expect(mux.isHeld('ring')).toBe(true)
    expect(log).toEqual(['down:tip', 'down:ring', 'up:tip'])
  })

  it('releaseAll(source) only drops that source', () => {
    const { mux, log } = make()
    mux.down('tip', 'lakey')
    mux.down('ring', 'lakey')
    mux.down('ring', 'serial')
    mux.releaseAll('lakey')
    expect(mux.isHeld('tip')).toBe(false)
    expect(mux.isHeld('ring')).toBe(true)
    expect(mux.holds('ring', 'serial')).toBe(true)
    expect(log).toEqual(['down:tip', 'down:ring', 'up:tip'])
  })

  it('releaseAll() opens every held contact once', () => {
    const { mux, log } = make()
    mux.down('tip', 'keyboard')
    mux.down('tip', 'lakey')
    mux.down('ring', 'serial')
    mux.releaseAll()
    expect(log).toEqual(['down:tip', 'down:ring', 'up:tip', 'up:ring'])
    mux.releaseAll()
    expect(log).toHaveLength(4)
    // a late release from the old owner is a no-op
    mux.up('tip', 'keyboard')
    expect(log).toHaveLength(4)
  })
})
