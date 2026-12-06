// A pretend server memory for the tests: the routes in server/frostbyte/memory.py,
// kept in a plain object the tests can look at and start from.

import type { Place, SetupWire } from './api.ts'
import { DEFAULT_SETUP, toWire } from './setup.ts'

export const QUICK: SetupWire = toWire(DEFAULT_SETUP)

export interface FakeMemory {
  setup: SetupWire
  places: Place[]
  theme: 'color' | 'mono'
}

export function freshMemory(): FakeMemory {
  return {
    setup: QUICK,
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
  if (path === '/api/places' && method === 'POST') {
    const name = String(body.name).trim()
    const folder = String(body.path).trim()
    if (!FULL_PATH.test(folder)) {
      return json({ detail: 'That is not a full folder path. It should look like D:\\Media\\Movies' }, 422)
    }
    if (memory.places.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      return json({ detail: `You already have a place called ${name}.` }, 409)
    }
    const added = { id: `place${memory.places.length}`, name, path: folder }
    memory.places.push(added)
    return json({ places: memory.places, added: added.id })
  }
  const place =/^\/api\/places\/([^/]+)$/.exec(path)
  if (place && method === 'DELETE') {
    memory.places = memory.places.filter((p) => p.id !== place[1])
    if (memory.setup.place === place[1]) memory.setup = { ...memory.setup, place: memory.places[0].id }
    return json({ places: memory.places, setup: memory.setup })
  }
  return null
}
