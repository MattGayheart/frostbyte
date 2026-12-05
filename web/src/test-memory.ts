// A pretend server memory for the tests: the routes in server/frostbyte/memory.py,
// kept in a plain object the tests can look at and start from.

import type { Place, Preset, SetupWire } from './api.ts'
import { DEFAULT_SETUP, toWire } from './presets/setup.ts'

export const QUICK: SetupWire = toWire(DEFAULT_SETUP)

export const STARTERS: Preset[] = [
  {
    id: 'music',
    name: 'Music albums',
    description: 'One file per song, in Artist and Album folders',
    setup: { ...QUICK, kind: 'audio', split: true, folders: [['artist'], ['title']], file: ['track', 'song'] },
  },
  { id: 'video', name: 'Quick video', description: 'One MP4, named by its title', setup: QUICK },
  { id: 'small', name: 'Small phone copies', description: '480p to save space', setup: { ...QUICK, quality: '480' } },
]

export interface FakeMemory {
  setup: SetupWire
  presets: Preset[]
  places: Place[]
  theme: 'color' | 'mono'
}

export function freshMemory(): FakeMemory {
  return {
    setup: QUICK,
    presets: structuredClone(STARTERS),
    places: [{ id: 'downloads', name: 'Downloads', path: 'C:\\Users\\me\\Downloads' }],
    theme: 'color',
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

const FULL_PATH = /^([A-Za-z]:[\\/]|\\\\|\/)/

/** The answer to a remembered-settings request, or null when the path is not one of them. */
export function memoryAnswer(path: string, init: RequestInit | undefined, memory: FakeMemory): Response | null {
  const method = init?.method ?? 'GET'
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
  if (path === '/api/remembered') return json(memory)
  if (path === '/api/setup' && method === 'PUT') {
    memory.setup = body as unknown as SetupWire
    return json({ setup: memory.setup })
  }
  if (path === '/api/presets' && method === 'POST') {
    const name = String(body.name).trim()
    if (!name) return json({ detail: 'Give the preset a name.' }, 422)
    const same = memory.presets.find((p) => p.name.toLowerCase() === name.toLowerCase())
    if (same) {
      same.setup = body.setup as SetupWire
      same.description = String(body.description) || same.description
      return json({ presets: memory.presets, saved: same.id })
    }
    const preset = { id: `p${memory.presets.length}`, name, description: String(body.description), setup: body.setup as SetupWire }
    memory.presets.push(preset)
    return json({ presets: memory.presets, saved: preset.id })
  }
  const preset = /^\/api\/presets\/([^/]+)$/.exec(path)
  if (preset) {
    const found = memory.presets.find((p) => p.id === preset[1])
    if (!found) return json({ detail: 'That preset is no longer there.' }, 404)
    if (method === 'DELETE') {
      if (memory.presets.length < 2) return json({ detail: 'FrostByte keeps at least one preset.' }, 409)
      memory.presets = memory.presets.filter((p) => p !== found)
    } else {
      const name = body.name === undefined ? undefined : String(body.name)
      if (name && memory.presets.some((p) => p !== found && p.name.toLowerCase() === name.toLowerCase())) {
        return json({ detail: `You already have a preset called ${name}. Choose another name.` }, 409)
      }
      if (name !== undefined) found.name = name
      if (body.description !== undefined) found.description = String(body.description)
    }
    return json({ presets: memory.presets })
  }
  if (path === '/api/places' && method === 'POST') {
    const name = String(body.name).trim()
    const folder = String(body.path).trim()
    if (!FULL_PATH.test(folder)) {
      return json({ detail: 'That is not a full folder path. It should look like D:\\Media\\Movies' }, 422)
    }
    if (memory.places.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      return json({ detail: `You already have a place called ${name}.` }, 409)
    }
    const place = { id: `place${memory.places.length}`, name, path: folder }
    memory.places.push(place)
    return json({ places: memory.places, added: place.id })
  }
  const place = /^\/api\/places\/([^/]+)$/.exec(path)
  if (place && method === 'DELETE') {
    memory.places = memory.places.filter((p) => p.id !== place[1])
    for (const p of memory.presets) if (p.setup.place === place[1]) p.setup = { ...p.setup, place: memory.places[0].id }
    if (memory.setup.place === place[1]) memory.setup = { ...memory.setup, place: memory.places[0].id }
    return json({ places: memory.places, presets: memory.presets, setup: memory.setup })
  }
  return null
}
