import { describe, expect, it } from 'vitest'
import { sharedLink } from './shared.ts'

describe('a link shared from a phone', () => {
  it('reads a link a phone shortcut added as it is', () => {
    expect(sharedLink('?url=https://www.youtube.com/watch?v=abc&list=xyz')).toBe('https://www.youtube.com/watch?v=abc&list=xyz')
    expect(sharedLink('?text=https://youtu.be/abc?si=k1')).toBe('https://youtu.be/abc?si=k1')
  })

  it('reads what the Share menu sends, with the link in the text or the url', () => {
    const shared = new URLSearchParams({ title: 'Big Buck Bunny', text: 'Watch this https://youtu.be/abc', url: '' })
    expect(sharedLink(`?${shared}`)).toBe('https://youtu.be/abc')
    expect(sharedLink(`?${new URLSearchParams({ url: 'https://archive.org/details/x' })}`)).toBe('https://archive.org/details/x')
  })

  it('finds nothing when nothing was shared', () => {
    expect(sharedLink('')).toBeNull()
    expect(sharedLink('?text=just%20words')).toBeNull()
    expect(sharedLink('?other=https://youtu.be/abc')).toBeNull()
  })
})
