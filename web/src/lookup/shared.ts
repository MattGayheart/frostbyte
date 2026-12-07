// A link shared to FrostByte from a phone, in the page's address.
//
// Two ways bring one: a shortcut on the phone opening ".../?url=<link>" (set up
// in Settings, Phones and tablets), and the phone's own Share menu where
// FrostByte is installed from an https address (the manifest's share_target,
// which sends ?title=...&text=...&url=...).

const LINK = /https?:\/\/[^\s"'<>]+/i

/** The first web link in some text, such as "Great video https://youtu.be/abc", or null. */
function firstLink(text: string): string | null {
  return LINK.exec(text)?.[0] ?? null
}

/** The link shared in the address's query (location.search), or null when there is none. */
export function sharedLink(search: string): string | null {
  const raw = search.replace(/^\?/, '')
  // A phone shortcut puts the link in as it is, without encoding it, so a
  // link's own "&list=..." would read as a separate part. Everything after
  // the first "=" is the shared text then.
  const plain = /^(?:url|text)=([\s\S]*)$/.exec(raw)
  if (plain && plain[1].includes('://')) return firstLink(plain[1])
  const params = new URLSearchParams(raw)
  for (const key of ['url', 'text', 'title']) {
    const found = firstLink(params.get(key) ?? '')
    if (found) return found
  }
  return null
}
