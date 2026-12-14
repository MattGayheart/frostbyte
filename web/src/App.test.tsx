import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import type {
  DataKind,
  DataReport,
  DownloadPlan,
  FileCheck,
  FirewallOutcome,
  FirewallState,
  FolderListing,
  Found,
  Health,
  Job,
  LinkWatch,
  NetworkState,
  NewWatch,
  SavedFile,
  Settings,
  Watch,
  WatchChange,
  WatchPreview,
} from './api.ts'
import { freshMemory, memoryAnswer, type FakeMemory } from './test-memory.ts'

function tool(key: string, name: string, over: Partial<Health['tools']['ytdlp']> = {}) {
  return {
    key,
    name,
    state: 'ready' as const,
    version: '1.0',
    path: `C:\\tools\\${name}.exe`,
    source: 'app' as const,
    can_download: true,
    help: null,
    download: { state: 'idle' as const, received: 0, total: 0, error: null, detail: null },
    ...over,
  }
}

const READY: Health = {
  app: { name: 'FrostByte', version: '0.1.0', packaged: true, update: null },
  ready: true,
  fetching: false,
  tools: {
    ytdlp: tool('ytdlp', 'yt-dlp', { version: '2026.11.23' }),
    ffmpeg: tool('ffmpeg', 'ffmpeg', { version: '7.1.1' }),
    deno: tool('deno', 'deno', { version: '2.5.6' }),
  },
  saving_to: { computer: 'Office PC', name: 'Downloads', folder: 'C:\\Users\\me\\Downloads' },
  here: true,
}

const NOTHING_INSTALLED: Health = {
  ...READY,
  ready: false,
  tools: {
    ytdlp: tool('ytdlp', 'yt-dlp', { state: 'missing', version: null, path: null, source: null }),
    ffmpeg: tool('ffmpeg', 'ffmpeg', { state: 'missing', version: null, path: null, source: null }),
    deno: tool('deno', 'deno', { state: 'missing', version: null, path: null, source: null }),
  },
}

const SETTINGS: Settings = {
  port: 8787,
  theme: 'color',
  signin_browser: null,
  check_updates: true,
  auto_update_tools: true,
  notifications: true,
  webhook: null,
  downloads_at_once: 0,
  one_step_finish: true,
  speed_limit: 0,
  pause_between: false,
  pause_seconds: 3,
  recommended_pause: 3,
  start_with_computer: { available: true, on: false, elsewhere: null, system: 'windows' },
  browsers: [
    { key: 'firefox', name: 'Firefox', found: true, easy: true },
    { key: 'chrome', name: 'Chrome', found: true, easy: false },
  ],
  running_port: 8787,
  default_port: 8787,
  min_port: 1024,
  max_port: 65535,
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** The watches the server holds, and what was asked of them. */
interface FakeWatching {
  watches: Watch[]
  made: NewWatch[]
  asked: { path: string; method: string; body: unknown }[]
  /** What Add finds at a link; a single video when left out. */
  preview?: (url: string) => WatchPreview
  /** Watches added by link. */
  linked?: LinkWatch[]
}

interface ServerOptions {
  watching?: FakeWatching
  /** What /api/notifications answers. No icon next to the clock and nothing sent, when left out. */
  notifications?: () => { system: boolean; latest: number; events: { id: number; title: string; message: string }[] }
  /** What "Send a test" gets back. Sent, when left out. */
  onTestWebhook?: (body: { webhook?: string }) => Response
  /** What the server remembers. A fresh first start when left out. */
  memory?: FakeMemory
  settings?: Settings
  onSave?: (body: { port: number }) => Response
  onLookup?: (body: { url: string }) => Response
  /** The Downloads list the server holds. Tests may change it between requests. */
  downloads?: Job[]
  onDownload?: (plan: DownloadPlan) => Response
  onCommand?: (plan: DownloadPlan) => Response
  /** Files already there. Left out, nothing is. */
  onCheck?: (plan: DownloadPlan) => Response
  onDetails?: (body: { url: string }) => Response | Promise<Response>
  /** Phones on the network. Left out, this is the computer itself with phones not allowed. */
  network?: FakeNetwork
  /** What FrostByte keeps, for "Clear what FrostByte keeps". Clearing records what was asked in cleared. */
  data?: { report: DataReport; cleared: DataKind[][] }
  /** The downloads "Show in folder" was asked for, by id. */
  shown?: string[]
  /** The folder browser's answers, by path; "" is the home folder. A path left out is not there. */
  folders?: Record<string, FolderListing>
  /** The record of saved files, newest first, for the Saved files page. */
  saved?: SavedFile[]
  /** The Saved files queries asked, and the files Show in folder was asked for. */
  savedAsked?: URLSearchParams[]
  savedShown?: string[]
}

interface FakeNetwork {
  state: NetworkState
  /** The PIN this device must give, or null when it is in. */
  pin?: string | null
  /** Windows Firewall. Left out, FrostByte is not on Windows and there is nothing to check. */
  firewall?: FirewallState
  /** What the Windows "Yes" window ends with. */
  outcome?: FirewallOutcome
}

const WINDOWS_FIREWALL: FirewallState = {
  supported: true,
  allowed: false,
  blocked: false,
  unknown: false,
  network: { name: '1634', adapter: 'Ethernet', public: false, wireless: false },
}

const OFF_NETWORK: NetworkState = {
  allowed: false,
  listening: false,
  pin_set: false,
  local: true,
  addresses: [
    { ip: '192.168.1.20', kind: 'home', url: 'http://192.168.1.20:8787' },
    { ip: '100.73.1.2', kind: 'tailscale', url: 'http://100.73.1.2:8787' },
  ],
}

/**
 * Pretend to be the server. Settings requests get `settings` (or what `onSave`
 * returns for a save), lookups get what `onLookup` returns, and everything
 * else gets `health`.
 */
function serverAnswers(health: Health, options: ServerOptions = {}) {
  let settings = options.settings ?? SETTINGS
  let queuePaused = false
  const onSave = options.onSave ?? ((body) => json({ ...settings, ...body }))
  const onLookup = options.onLookup ?? (() => json({ detail: { what: 'No lookup prepared', todo: '', details: '', retry: false } }, 502))
  const memory = options.memory ?? freshMemory()
  const network = options.network ?? { state: { ...OFF_NETWORK } }
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/access') return json({ local: network.state.local, pin_needed: !!network.pin })
    if (path === '/api/unlock') {
      const { pin } = JSON.parse(String(init?.body)) as { pin: string }
      if (pin !== network.pin) return json({ detail: 'That PIN is not right. Check it on the computer and try again.' }, 401)
      network.pin = null
      return json({ ok: true })
    }
    if (network.pin && path.startsWith('/api/')) return json({ detail: 'Enter the PIN first.' }, 401)
    if (path.startsWith('/api/network/firewall')) {
      let wall = network.firewall ?? { ...WINDOWS_FIREWALL, supported: false }
      const outcome = network.outcome ?? 'done'
      if (path.endsWith('/open')) return json({ opened: true })
      if (path.endsWith('/allow') && outcome === 'done') wall = { ...wall, allowed: true, blocked: false }
      if (path.endsWith('/home') && outcome === 'done' && wall.network) wall = { ...wall, network: { ...wall.network, public: false } }
      network.firewall = wall
      return path === '/api/network/firewall' ? json(wall) : json({ outcome, firewall: wall })
    }
    if (path === '/api/network') {
      if (init?.method === 'PUT') {
        const change = JSON.parse(String(init.body)) as { allowed?: boolean; pin?: string | null }
        if (change.allowed !== undefined) network.state = { ...network.state, allowed: change.allowed, listening: change.allowed }
        if ('pin' in change) network.state = { ...network.state, pin_set: change.pin !== null }
      }
      return json(network.state)
    }
    if (path === '/api/settings') {
      if (init?.method === 'PUT') {
        const change = JSON.parse(String(init.body)) as {
          port?: number
          theme?: 'color' | 'mono'
          signin_browser?: string | null
          downloads_at_once?: number
          start_with_computer?: boolean
        }
        if (change.start_with_computer !== undefined) {
          settings = { ...settings, start_with_computer: { ...settings.start_with_computer, on: change.start_with_computer, elsewhere: null } }
          return json(settings)
        }
        if (change.downloads_at_once !== undefined) {
          settings = { ...settings, downloads_at_once: change.downloads_at_once }
          return json(settings)
        }
        if ('signin_browser' in change) {
          settings = { ...settings, signin_browser: change.signin_browser ?? null }
          return json(settings)
        }
        if (change.theme) {
          memory.theme = change.theme
          return json({ ...settings, theme: change.theme })
        }
        return onSave(change as { port: number })
      }
      return json(settings)
    }
    const remembered = memoryAnswer(path, init, memory)
    if (remembered) return remembered
    if (path === '/api/lookup') return onLookup(JSON.parse(String(init?.body)) as { url: string })
    if (path === '/api/lookup/details') {
      const onDetails =
        options.onDetails ?? (() => json({ detail: { what: 'No details prepared', todo: '', details: '', retry: false } }, 502))
      return onDetails(JSON.parse(String(init?.body)) as { url: string })
    }
    const downloads = options.downloads ?? []
    if (path === '/api/downloads' && init?.method === 'POST') {
      return (options.onDownload ?? (() => json({ added: [] }, 202)))(JSON.parse(String(init.body)) as DownloadPlan)
    }
    if (path === '/api/data' && options.data) return json(options.data.report)
    if (path === '/api/data/clear' && options.data) {
      const { items } = JSON.parse(String(init?.body)) as { items: DataKind[] }
      options.data.cleared.push(items)
      const report = options.data.report
      for (const item of items) {
        if (item === 'downloads') report.downloads = 0
        else if (item === 'saved') report.saved = 0
        else if (item === 'settings') report.settings = false
        else if (item === 'places') report.places = 0
        else if (item === 'phones') report.phones = false
        else report.log = 0
      }
      return json(report)
    }
    if (path === '/api/downloads/check') {
      return (options.onCheck ?? (() => json({ files: [] })))(JSON.parse(String(init?.body)) as DownloadPlan)
    }
    if (path === '/api/downloads/command') {
      return (options.onCommand ?? (() => json({ command: 'yt-dlp -- https://example.com', videos: 1 })))(
        JSON.parse(String(init?.body)) as DownloadPlan,
      )
    }
    if (path.startsWith('/api/watches')) {
      const watching = options.watching ?? { watches: [], made: [], asked: [] }
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : null
      if (path === '/api/watches' && method === 'GET') return json({ watches: watching.watches, shortest_minutes: 15 })
      if (path === '/api/watches/preview') {
        const { url } = body as { url: string }
        const found = watching.preview?.(url)
        return found ? json(found) : json({ detail: 'This link is one video. Watch a channel or a playlist for its new videos.' }, 422)
      }
      if (path === '/api/watches/link') {
        const made = body as LinkWatch
        ;(watching.linked ??= []).push(made)
        const now = Date.now() / 1000
        const watch: Watch = {
          id: `linked${watching.linked.length}`,
          url: made.url,
          title: made.title,
          channel: null,
          thumbnail: null,
          every: made.every,
          start: made.start,
          mode: made.mode,
          paused: false,
          created: now,
          last_checked: now,
          next_check: made.start ?? now + 86400,
          checking: false,
          problem: null,
          waiting: [],
          last_new: null,
          filters: made.filters,
          what: made.kind === 'audio' ? `Audio · ${made.sound.toUpperCase()}` : 'Video · Best quality · MP4',
          place: 'Downloads',
          choices: { kind: made.kind, quality: made.quality, container: made.container, sound: made.sound, place: made.place },
        }
        watching.watches.push(watch)
        return json(watch, 201)
      }
      if (path === '/api/watches' && method === 'POST') {
        const made = body as NewWatch
        if (!made.again && watching.watches.some((w) => w.url === made.url)) {
          return json({ detail: 'FrostByte is already watching this.' }, 409)
        }
        watching.made.push(made)
        return json({ id: 'new' }, 201)
      }
      watching.asked.push({ path, method, body })
      const [, , , id, action] = path.split('/')
      const watch = watching.watches.find((w) => w.id === id)
      if (!watch) return json({ detail: 'FrostByte is not watching that any more.' }, 404)
      if (method === 'DELETE') {
        watching.watches = watching.watches.filter((w) => w.id !== id)
        return json({ watches: watching.watches })
      }
      if (method === 'PUT') {
        const change = body as WatchChange
        Object.assign(watch, change)
        // As the server does: no words and no length take the filters away.
        if (change.filters && !change.filters.words.length && change.filters.longer_than === null) watch.filters = null
      }
      if (action === 'check') watch.checking = true
      if (action === 'download' || action === 'dismiss') watch.waiting = []
      return json({ ...watch })
    }
    if (path === '/api/notifications/test') {
      return (options.onTestWebhook ?? (() => json({ sent: true })))(JSON.parse(String(init?.body)) as { webhook?: string })
    }
    if (path.startsWith('/api/notifications')) {
      return json(options.notifications?.() ?? { system: false, latest: 0, events: [] })
    }
    if (path === '/api/downloads') return json({ downloads, paused: queuePaused })
    if (path === '/api/downloads/queue') {
      queuePaused = (JSON.parse(String(init?.body)) as { paused: boolean }).paused
      return json({ downloads, paused: queuePaused })
    }
    const control = /^\/api\/downloads\/([^/]+)\/(pause|resume|move)$/.exec(path)
    if (control) {
      const one = downloads.find((d) => d.id === control[1])
      if (!one) return json({ detail: 'There is no waiting download with that id.' }, 404)
      if (control[2] !== 'move') one.held = control[2] === 'pause'
      else {
        const { where } = JSON.parse(String(init?.body)) as { where: string }
        const waiting = downloads.filter((d) => d.state === 'waiting')
        const at = waiting.indexOf(one)
        const to = Math.max(0, Math.min(waiting.length - 1, { up: at - 1, down: at + 1, top: 0, bottom: waiting.length - 1 }[where] ?? at))
        if (to !== at) {
          const other = waiting[to]
          downloads.splice(downloads.indexOf(one), 1)
          const place = downloads.indexOf(other)
          downloads.splice(to < at ? place : place + 1, 0, one)
        }
      }
      return json({ downloads, paused: queuePaused })
    }
    if (path === '/api/downloads/cancel') {
      const going = downloads.filter((d) => d.state !== 'done' && d.state !== 'failed')
      for (const d of going) downloads.splice(downloads.indexOf(d), 1)
      queuePaused = false
      return json({ cancelled: going.length, downloads, paused: queuePaused })
    }
    if (path === '/api/downloads/clear') {
      const done = downloads.filter((d) => d.state === 'done')
      for (const d of done) downloads.splice(downloads.indexOf(d), 1)
      return json({ cleared: done.length, downloads })
    }
    const openSaved = /^\/api\/saved\/(\d+)\/open$/.exec(path)
    if (openSaved) {
      options.savedShown?.push(`open ${openSaved[1]}`)
      return json({ opened: true })
    }
    if (path === '/api/saved/show') {
      const { path: file } = JSON.parse(String(init?.body)) as { path: string }
      options.savedShown?.push(file)
      return json({ shown: true })
    }
    if (path.startsWith('/api/saved')) {
      const query = new URLSearchParams(path.split('?')[1] ?? '')
      options.savedAsked?.push(query)
      const all = options.saved ?? []
      const search = (query.get('search') ?? '').toLowerCase()
      const files = all.filter(
        (f) =>
          (!search || f.title.toLowerCase().includes(search) || f.path.toLowerCase().includes(search)) &&
          (!query.get('kind') || f.what.toLowerCase().startsWith(String(query.get('kind')))) &&
          (!query.get('format') || f.format === query.get('format')),
      )
      return json({
        total: all.length,
        matching: files.length,
        files,
        formats: [...new Set(all.map((f) => f.format))].sort(),
        kinds: [...new Set(all.map((f) => f.what.split(' ')[0].toLowerCase()))].sort(),
      })
    }
    if (path.startsWith('/api/folders')) {
      const asked = new URLSearchParams(path.split('?')[1] ?? '').get('path') ?? ''
      const listing = options.folders?.[asked]
      return listing ? json(listing) : json({ detail: 'That folder is not there.' }, 404)
    }
    const action = /^\/api\/downloads\/([^/]+)(\/retry|\/show|\/open)?$/.exec(path)
    if (action) {
      const job = downloads.find((d) => d.id === action[1])
      if (!job) return json({ detail: 'There is no download with that id.' }, 404)
      if (action[2] === '/show') {
        options.shown?.push(job.id)
        return json({ shown: true })
      }
      if (action[2] === '/open') {
        options.shown?.push(`open ${job.id}`)
        return json({ opened: true })
      }
      if (action[2]) Object.assign(job, { state: 'waiting', percent: 0, problem: null, retry_at: null })
      else downloads.splice(downloads.indexOf(job), 1)
      return json({ downloads })
    }
    return json(health)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const theme = () => document.documentElement.dataset.theme

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('theme toggle', () => {
  it('starts in Color and switches to Monochrome and back', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    expect(theme()).toBe('color')

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const color = screen.getByRole('button', { name: /^Color/ })
    const mono = screen.getByRole('button', { name: /^Monochrome/ })
    expect(color.getAttribute('aria-pressed')).toBe('true')
    expect(mono.getAttribute('aria-pressed')).toBe('false')

    await user.click(mono)
    expect(theme()).toBe('mono')
    expect(mono.getAttribute('aria-pressed')).toBe('true')
    expect(color.getAttribute('aria-pressed')).toBe('false')

    await user.click(color)
    expect(theme()).toBe('color')
    expect(color.getAttribute('aria-pressed')).toBe('true')
  })

  it('remembers the chosen theme the next time the page opens', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    const first = render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('button', { name: /^Monochrome/ }))
    first.unmount()
    delete document.documentElement.dataset.theme

    render(<App />)
    expect(theme()).toBe('mono')
  })

  it('closes the Settings panel with Done', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('group', { name: 'Appearance' })).toBeNull()
  })
})

describe('first-run status card', () => {
  it('opens on the link box once every tool is ready, with their versions in Settings', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByRole('textbox', { name: 'Video or playlist link' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Get the helper/ })).toBeNull()

    expect(screen.getByText(/Files are saved on this computer\./)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByText('Folders on this computer.')).toBeTruthy()
    expect(screen.getByText('2026.11.23')).toBeTruthy()
    expect(screen.getByText('7.1.1')).toBeTruthy()
    expect(screen.getByText('2.5.6')).toBeTruthy()
  })

  it('names the computer the files are saved on when opened on a phone', async () => {
    serverAnswers({ ...READY, here: false })
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText(/Files are saved on Office PC, not on this device\./)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByText(/^Folders on Office PC, not on the device you are holding\./)).toBeTruthy()
  })

  it('offers to fetch the tools when they are missing, and asks the server to', async () => {
    const fetchMock = serverAnswers(NOTHING_INSTALLED)
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText('FrostByte needs three helper tools')).toBeTruthy()
    expect(screen.getAllByText('Not installed yet')).toHaveLength(3)
    expect(screen.getByText('About a 45 MB download')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Get the helper tools' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/tools/fetch', { method: 'POST' })
  })

  it('asks for just deno when the other tools are already there', async () => {
    const fetchMock = serverAnswers({
      ...READY,
      ready: false,
      tools: { ...READY.tools, deno: NOTHING_INSTALLED.tools.deno },
    })
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText('FrostByte needs one more helper tool')).toBeTruthy()
    expect(screen.getByText(/JavaScript checks YouTube uses/)).toBeTruthy()
    expect(screen.getByText('About a 45 MB download')).toBeTruthy()
    expect(screen.getAllByText('Not installed yet')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Get the helper tool' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/tools/fetch', { method: 'POST' })
  })

  it('says so plainly when the server cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    render(<App />)
    expect(await screen.findByText('FrostByte is not answering')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

describe('a new FrostByte', () => {
  const NEWER = { version: '0.6.0', url: 'https://github.com/MattGayheart/frostbyte/releases/tag/v0.6.0', dismissed: false }

  it('is announced on the computer, with how to get it and Not now', async () => {
    const fetchMock = serverAnswers({ ...READY, app: { ...READY.app, update: NEWER } })
    const user = userEvent.setup()
    render(<App />)
    const notice = await screen.findByRole('region', { name: 'FrostByte 0.6.0 is out' })
    expect(within(notice).getByText(/^You have 0\.1\.0\. Download the new one, quit FrostByte from its icon/)).toBeTruthy()
    const link = within(notice).getByRole('link', { name: 'See what’s new and download' })
    expect(link.getAttribute('href')).toBe(NEWER.url)
    expect(link.getAttribute('target')).toBe('_blank')

    await user.click(within(notice).getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('region', { name: 'FrostByte 0.6.0 is out' })).toBeNull()
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"dismiss_update":"0.6.0"}' }))
  })

  it('says to get the newest code when running from the source code', async () => {
    serverAnswers({ ...READY, app: { ...READY.app, packaged: false, update: NEWER } })
    render(<App />)
    expect(await screen.findByText('You have 0.1.0. Get the newest code, then start FrostByte again.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'See what’s new' })).toBeTruthy()
  })

  it('is not announced once dismissed, or on a phone', async () => {
    serverAnswers({ ...READY, app: { ...READY.app, update: { ...NEWER, dismissed: true } } })
    const { unmount } = render(<App />)
    expect(await screen.findByRole('button', { name: 'Settings' })).toBeTruthy()
    expect(screen.queryByText('FrostByte 0.6.0 is out')).toBeNull()
    unmount()

    serverAnswers({ ...READY, here: false, app: { ...READY.app, update: NEWER } })
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Settings' })).toBeTruthy()
    expect(screen.queryByText('FrostByte 0.6.0 is out')).toBeNull()
  })

  it('can be turned off in Settings', async () => {
    const fetchMock = serverAnswers({ ...READY, app: { ...READY.app, update: NEWER } })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const toggle = await screen.findByRole('switch', { name: 'Tell me when a new FrostByte is out' })
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    expect(screen.getByText('FrostByte looks every 6 hours. You have 0.1.0.')).toBeTruthy()

    await user.click(toggle)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"check_updates":false}' }))
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
  })
})

describe('browser sign-in setting', () => {
  it('is off at first, and signs in through the browser chosen', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const group = await screen.findByRole('group', { name: 'Sign in through your browser' })
    const off = within(group).getByRole('button', { name: /^Off/ })
    expect(off.getAttribute('aria-pressed')).toBe('true')

    await user.click(within(group).getByRole('button', { name: /^Firefox/ }))
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signin_browser: 'firefox' }),
    })
    await waitFor(() =>
      expect(within(group).getByRole('button', { name: /^Firefox/ }).getAttribute('aria-pressed')).toBe('true'),
    )
    expect(screen.queryByText(/cannot share its sign-in while it is open/)).toBeNull()

    // Chrome locks its sign-in, so choosing it says what to expect.
    await user.click(within(group).getByRole('button', { name: /^Chrome/ }))
    expect(await screen.findByText(/^Chrome cannot share its sign-in while it is open/)).toBeTruthy()

    await user.click(off)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"signin_browser":null}' }))
    await waitFor(() => expect(off.getAttribute('aria-pressed')).toBe('true'))
  })

  it('shows a phone the choice without letting it change it', async () => {
    serverAnswers({ ...READY, here: false }, { settings: { ...SETTINGS, signin_browser: 'firefox' } })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const group = await screen.findByRole('group', { name: 'Sign in through your browser' })
    const firefox = within(group).getByRole('button', { name: /^Firefox/ }) as HTMLButtonElement
    expect(firefox.getAttribute('aria-pressed')).toBe('true')
    expect(firefox.disabled).toBe(true)
    expect(screen.getByText('Choose this on the computer running FrostByte.')).toBeTruthy()
  })
})

describe('port setting', () => {
  async function openSettings() {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const field = await screen.findByRole('textbox', { name: 'Port' })
    return { user, field }
  }

  it('shows the address FrostByte is answering at and the saved port', async () => {
    serverAnswers(READY)
    const { field } = await openSettings()
    expect((field as HTMLInputElement).value).toBe('8787')
    expect(screen.getByText('http://localhost:8787')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Save port' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('saves a new port and says to restart', async () => {
    const fetchMock = serverAnswers(READY)
    const { user, field } = await openSettings()
    await user.clear(field)
    await user.type(field, '9000')
    await user.click(screen.getByRole('button', { name: 'Save port' }))

    expect(fetchMock).toHaveBeenCalledWith('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port: 9000 }),
    })
    expect((await screen.findByRole('status')).textContent).toBe(
      'Saved. Restart FrostByte to use it, then open http://localhost:9000.',
    )
  })

  it('refuses a port out of range without asking the server', async () => {
    const fetchMock = serverAnswers(READY)
    const { user, field } = await openSettings()
    await user.clear(field)
    await user.type(field, '80')
    await user.click(screen.getByRole('button', { name: 'Save port' }))

    expect(screen.getByRole('alert').textContent).toBe('Choose a port from 1024 to 65535.')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/settings', expect.objectContaining({ method: 'PUT' }))
  })

  it("shows the server's explanation when it refuses", async () => {
    serverAnswers(READY, {
      onSave: () =>
        json({ detail: 'Another program on this computer is already using port 9000. Choose a different one.' }, 409),
    })
    const { user, field } = await openSettings()
    await user.clear(field)
    await user.type(field, '9000')
    await user.click(screen.getByRole('button', { name: 'Save port' }))

    expect((await screen.findByRole('alert')).textContent).toContain('already using port 9000')
  })
})

// --- Looking up a link ---------------------------------------------------------

const MEDIA = {
  duration: 100,
  qualities: [
    { id: 'best', height: 2160, fps: 30, bytes: 3_100_000_000 },
    { id: '1080', height: 1080, fps: 30, bytes: 820_000_000 },
  ],
  audio: {
    codec: 'Opus',
    kbps: 160,
    choices: [
      { id: 'mp3', original: false, bytes: 58_000_000 },
      { id: 'm4a', original: false, bytes: 39_000_000 },
      { id: 'opus', original: true, bytes: 38_000_000 },
      { id: 'flac', original: false, bytes: 240_000_000 },
    ],
  },
  formats: [
    { id: '313', kind: 'video', quality: '2160p · 30 fps', made_with: 'VP9 · webm · video only', bytes: 3_000_000_000 },
    { id: '137', kind: 'video', quality: '1080p · 30 fps', made_with: 'H.264 · mp4 · video only', bytes: 780_000_000 },
    { id: '251', kind: 'audio', quality: 'Audio · 160 kbps', made_with: 'Opus · webm · audio only', bytes: 38_000_000 },
  ],
  subtitles: ['en'],
} satisfies Found['media']

const FOUND_VIDEO: Found = {
  kind: 'video',
  url: 'https://www.youtube.com/watch?v=abc',
  site: 'Youtube',
  title: 'Restoring a 1968 Wooden Sailboat',
  channel: 'Harbor Light Workshop',
  thumbnail: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
  duration: 2538,
  upload_date: '2026-03-14',
  chapters: 0,
  subtitles: ['en'],
  entries: [],
  media: MEDIA,
  details: {
    url: 'https://www.youtube.com/watch?v=abc',
    title: 'Restoring a 1968 Wooden Sailboat',
    channel: 'Harbor Light Workshop',
    upload_date: '2026-03-14',
    release_year: null,
    chapters: [],
  },
}

const FOUND_PLAYLIST: Found = {
  ...FOUND_VIDEO,
  kind: 'playlist',
  url: 'https://www.youtube.com/playlist?list=xyz',
  title: 'Late Night Jazz Albums',
  duration: null,
  chapters: null,
  subtitles: [],
  entries: [
    { index: 1, title: 'Harbor Lights (Full Album)', channel: null, duration: 100, url: 'a', available: true },
    { index: 2, title: 'Northern Line (Full Album)', channel: null, duration: 100, url: 'b', available: true },
    { index: 3, title: '[Private video]', channel: null, duration: null, url: 'c', available: false },
  ],
}

async function lookUpLink(link: string) {
  const user = userEvent.setup()
  render(<App />)
  const box = await screen.findByRole('textbox', { name: 'Video or playlist link' })
  await user.type(box, link)
  await user.click(screen.getByRole('button', { name: 'Look it up' }))
  return user
}

const pressed = (element: HTMLElement) => element.getAttribute('aria-pressed') === 'true'

describe('looking up a link', () => {
  it('says plainly when the text is not a link, without asking the server', async () => {
    const fetchMock = serverAnswers(READY)
    await lookUpLink('cool video about boats')
    expect(screen.getByRole('alert').textContent).toContain('That does not look like a link')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/lookup', expect.anything())
  })

  it('asks whether a video opened from a playlist means the video or the whole playlist', async () => {
    const asked: string[] = []
    const fetchMock = serverAnswers(READY, {
      onLookup: ({ url }) => {
        asked.push(url)
        return json(url.includes('/playlist?') ? FOUND_PLAYLIST : FOUND_VIDEO)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=xAqikLjN_ks&list=PL1tiwbzkOjQ&index=3')
    const question = screen.getByRole('group', { name: 'This link is a video in a playlist. Which do you want?' })
    expect(fetchMock).not.toHaveBeenCalledWith('/api/lookup', expect.anything())

    await user.click(within(question).getByRole('button', { name: /^The whole playlist/ }))
    expect(await screen.findByText('Found a playlist')).toBeTruthy()
    expect(asked).toEqual(['https://www.youtube.com/playlist?list=PL1tiwbzkOjQ'])
    expect((screen.getByRole('textbox', { name: 'Video or playlist link' }) as HTMLInputElement).value).toBe(
      'https://www.youtube.com/playlist?list=PL1tiwbzkOjQ',
    )
    expect(screen.queryByRole('group', { name: /Which do you want/ })).toBeNull()

    const box = screen.getByRole('textbox', { name: 'Video or playlist link' })
    await user.clear(box)
    await user.type(box, 'https://youtu.be/xAqikLjN_ks?list=PL1tiwbzkOjQ')
    await user.click(screen.getByRole('button', { name: 'Look it up' }))
    await user.click(screen.getByRole('button', { name: /^Just this video/ }))
    expect(await screen.findByText('Found a video')).toBeTruthy()
    expect(asked[1]).toBe('https://www.youtube.com/watch?v=xAqikLjN_ks')
  })

  it('shows what was found and the choices it offers', async () => {
    const fetchMock = serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    await lookUpLink('youtube.com/watch?v=abc')

    expect(fetchMock).toHaveBeenCalledWith('/api/lookup', expect.objectContaining({ body: JSON.stringify({ url: 'https://youtube.com/watch?v=abc' }) }))
    expect(await screen.findByText('Found a video')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Restoring a 1968 Wooden Sailboat' })).toBeTruthy()
    expect(screen.getByText('42 min 18 s')).toBeTruthy()
    expect(screen.getByText('No chapters')).toBeTruthy()
    expect(screen.getByText('Subtitles: English')).toBeTruthy()

    const best = screen.getByRole('button', { name: /^Best available/ })
    expect(best.textContent).toContain('4K · 2160p')
    expect(best.textContent).toContain('About 3.1 GB')
    expect(pressed(best)).toBe(true)
    expect(screen.getByRole('button', { name: /^Full HD/ }).textContent).toContain('About 820 MB')
    expect(screen.queryByRole('checkbox')).toBeNull() // no playlist checklist for one video
  })

  it('treats the format list and the cards as one choice', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await user.click(await screen.findByRole('button', { name: 'See every video format this link offers' }))

    // Only video formats are listed while Video is chosen.
    expect(screen.queryByRole('button', { name: /^Format 251/ })).toBeNull()
    const row = screen.getByRole('button', { name: /^Format 137/ })
    await user.click(row)
    expect(pressed(row)).toBe(true)
    expect(pressed(screen.getByRole('button', { name: /^Best available/ }))).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Hide the format list' }))
    expect(screen.getByRole('button', { name: 'Using exact format 137. Show the format list' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /^Full HD/ }))
    expect(screen.getByRole('button', { name: 'See every video format this link offers' })).toBeTruthy()
  })

  it('offers sound formats for Audio only and names the original', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await user.click(await screen.findByRole('button', { name: /^Audio only/ }))

    expect(screen.getByText('The original sound is Opus, 160 kbps. Any other choice here is converted from it.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Opus/ }).textContent).toContain('The original, not converted')
    expect(screen.queryByRole('group', { name: 'Picture quality' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'File type' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'See every audio format this link offers' }))
    expect(screen.getByRole('button', { name: /^Format 251/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Format 137/ })).toBeNull()
  })

  it('lists a playlist to pick from, and sizes follow what is picked', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_PLAYLIST) })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')

    expect(await screen.findByText('Found a playlist')).toBeTruthy()
    expect(screen.getByText('2 of 2 picked')).toBeTruthy()
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.map((b) => b.checked)).toEqual([true, true, false])
    expect(boxes[2].disabled).toBe(true)
    expect(screen.getByText('Not available')).toBeTruthy()
    // Two 100 s videos picked; sizes were read from one 100 s video.
    expect(screen.getByRole('button', { name: /^Full HD/ }).textContent).toContain('About 1.6 GB')

    await user.click(boxes[1])
    expect(screen.getByText('1 of 2 picked')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Full HD/ }).textContent).toContain('About 820 MB')

    await user.click(screen.getByRole('button', { name: 'Pick all' }))
    expect(screen.getByText('2 of 2 picked')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(screen.getByText('0 of 2 picked')).toBeTruthy()
  })

  it('explains a failed lookup, with Try again and the raw details', async () => {
    let calls = 0
    serverAnswers(READY, {
      onLookup: () => {
        calls += 1
        return calls === 1
          ? json({ detail: { what: 'FrostByte could not reach the site', todo: 'Check this computer is online, then try again.', details: 'ERROR: getaddrinfo failed', retry: true } }, 502)
          : json(FOUND_VIDEO)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('FrostByte could not reach the site')
    expect(alert.textContent).toContain('Check this computer is online')
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText('ERROR: getaddrinfo failed')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Found a video')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

const job = (over: Partial<Job>): Job => ({
  id: 'j1',
  title: 'Restoring a 1968 Wooden Sailboat',
  what: 'Video · Best quality · MP4',
  state: 'waiting',
  percent: 0,
  speed: null,
  eta: null,
  step: null,
  step_percent: null,
  step_eta: null,
  file: null,
  files: 1,
  retry_at: null,
  retries: 0,
  problem: null,
  held: false,
  size: null,
  size_exact: false,
  ...over,
  // Each stands alone unless a test puts some in one batch.
  batch: over.batch ?? over.id ?? 'j1',
  batch_title: over.batch_title ?? '',
})

const switchFor = (name: string) => screen.getByRole('switch', { name })
const checked = (element: HTMLElement) => element.getAttribute('aria-checked') === 'true'
const summaryValue = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent

describe('extras, the summary and downloading', () => {
  it('turns off extras that cannot apply and says why', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')

    // The details inside the file have their own step, 4.
    expect(screen.queryByRole('switch', { name: 'Details inside the file' })).toBeNull()
    expect(checked(switchFor('Details inside the file (metadata)'))).toBe(true)
    expect(checked(switchFor('Skip sponsors'))).toBe(false)
    expect(screen.getByRole('group', { name: 'Subtitle languages' })).toBeTruthy()
    expect(pressed(screen.getByRole('button', { name: 'English' }))).toBe(true)

    await user.click(screen.getByRole('button', { name: /^WebM/ }))
    const cover = switchFor('Cover picture')
    expect(checked(cover)).toBe(false)
    expect((cover as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Not available for WebM files. Pick MP4 or MKV to use it.')).toBeTruthy()

    // A video without chapters cannot give its file chapters.
    expect(checked(switchFor('Chapters'))).toBe(false)
    expect((switchFor('Chapters') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('This video has no chapters.')).toBeTruthy()

    // Sound files cannot hold subtitles, so the switch is not offered at all.
    await user.click(screen.getByRole('button', { name: /^Audio only/ }))
    expect(screen.queryByRole('switch', { name: 'Subtitles' })).toBeNull()
    // The cover picture is back for audio, which has no WebM.
    expect(checked(switchFor('Cover picture'))).toBe(true)

    await user.click(switchFor('Skip sponsors'))
    expect(screen.getByRole('group', { name: 'Segments to cut' })).toBeTruthy()
    expect(summaryValue('Skipping')).toBe('sponsor reads, self-promotion')
  })

  it('offers Skip sponsors only for YouTube', async () => {
    serverAnswers(READY, { onLookup: () => json({ ...FOUND_VIDEO, site: 'Vimeo' }) })
    await lookUpLink('https://vimeo.com/123')
    await screen.findByText('Found a video')
    expect(screen.queryByRole('switch', { name: 'Skip sponsors' })).toBeNull()
    expect(screen.getByText(/only covers YouTube, so it is not offered here/)).toBeTruthy()
    expect(screen.queryByText('Skipping', { selector: 'dt' })).toBeNull()
  })

  it('turns the cover off for a video without a picture', async () => {
    serverAnswers(READY, { onLookup: () => json({ ...FOUND_VIDEO, thumbnail: null }) })
    await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')
    expect((switchFor('Cover picture') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('This video has no picture to use.')).toBeTruthy()
    expect(summaryValue('Extras')).toBe('subtitles')
  })

  it("shows the video's picture as the cover in the player preview while the cover is on", async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')
    await user.click(row('Restoring a 1968 Wooden Sailboat'))
    const art = () => screen.getByRole('group', { name: 'What your player will show' }).querySelector('img')
    expect(art()?.getAttribute('src')).toBe('https://i.ytimg.com/vi/abc/hqdefault.jpg')
    await user.click(switchFor('Cover picture'))
    expect(art()).toBeNull()
  })

  it('offers chapters for a playlist, and not once each chapter is its own file', async () => {
    serverAnswers(READY, { onLookup: () => json(ALBUMS), onDetails: ({ url }) => json(ALBUM_DETAILS[url]) })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')
    await screen.findByText('Found a playlist')
    expect(checked(switchFor('Chapters'))).toBe(true)
    expect(screen.getByText('Videos without chapters are saved without them.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /^One file per chapter/ }))
    expect(checked(switchFor('Chapters'))).toBe(false)
    expect(screen.getByText('Each chapter is already its own file (step 3).')).toBeTruthy()
  })

  it('sums up what is about to be saved, and downloads from there', async () => {
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [job({})] }, 202)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')

    expect(summaryValue('Saving')).toBe('Video · Best available (2160p) · MP4')
    expect(summaryValue('Files')).toBe('1 file')
    expect(summaryValue('Extras')).toBe('cover picture, subtitles')
    expect(summaryValue('Metadata')).toBe('On')
    expect(summaryValue('Size')).toBe('About 3.1 GB')
    expect(summaryValue('First file')).toBe('C:\\Users\\me\\Downloads\\Restoring a 1968 Wooden Sailboat.mp4')

    await user.click(screen.getByRole('button', { name: /^Audio only/ }))
    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    expect(await screen.findByText('Added to the Downloads list.')).toBeTruthy()
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({
      kind: 'audio',
      sound: 'mp3',
      exact: null,
      extras: { details: true, cover: true, subtitles: false, subtitle_languages: [], chapters: false, sponsors: false },
      items: [
        {
          url: FOUND_VIDEO.url,
          title: FOUND_VIDEO.title,
          folders: [],
          name: 'Restoring a 1968 Wooden Sailboat',
          tags: { title: 'Restoring a 1968 Wooden Sailboat', artist: 'Harbor Light Workshop', album: '', track: null, year: '2026' },
          chapters: [],
          size: 58_000_000, // the MP3's size, for the Downloads list until yt-dlp says
        },
      ],
    })

    // The same names cannot go twice by accident; changing one allows it again.
    expect((screen.getByRole('button', { name: 'Added to Downloads' }) as HTMLButtonElement).disabled).toBe(true)
    await user.click(row('Restoring a 1968 Wooden Sailboat'))
    await user.clear(screen.getByLabelText(/^Year/))
    await user.type(screen.getByLabelText(/^Year/), '1968')
    expect(screen.getByText(/You changed something since adding them/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Download 1 file' }) as HTMLButtonElement).disabled).toBe(false)

    // Looking the same link up again starts afresh, with nothing said about the last download.
    await user.click(screen.getByRole('button', { name: 'Look it up' }))
    await waitFor(() => expect(screen.queryByText(/You changed something since adding them/)).toBeNull())
    expect(screen.queryByText('Added to the Downloads list.')).toBeNull()
  })

  it('saves only part of a video, and waits for times that work', async () => {
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [job({})] }, 202)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')
    expect(screen.queryByLabelText('From')).toBeNull()
    await user.click(switchFor('Only part of it'))
    const from = screen.getByLabelText('From') as HTMLInputElement
    const to = screen.getByLabelText('To') as HTMLInputElement
    expect(to.placeholder).toBe('42:18')

    // Nothing typed yet: Download waits, and says why, without calling the empty boxes wrong.
    const waiting = 'Type where the part starts or ends, or switch "Only part of it" off.'
    expect((screen.getByRole('button', { name: waiting }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(from.getAttribute('aria-invalid')).toBeNull()

    await user.type(from, '1:30')
    await user.type(to, '4:05')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(summaryValue('Part')).toBe('1:30 to 4:05 (2 min 35 s)')
    expect(summaryValue('Size')).toBe(`About ${Math.round((3_100_000_000 * 155) / 2538 / 1e6)} MB`)
    // The site's chapters and sponsor segments are timed for the whole video.
    expect(screen.getAllByText('Not for part of a video: they are timed for the whole of it.')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    expect(await screen.findByText('Added to the Downloads list.')).toBeTruthy()
    expect(plans[0].items[0].part).toEqual({ start: 90, end: 245 })
    expect(plans[0].extras).toMatchObject({ chapters: false, sponsors: false })

    await user.clear(to)
    await user.type(to, '1:00')
    expect(screen.getByRole('alert').textContent).toBe('The part has to end after it starts.')

    // Switched off, the whole video is saved again.
    await user.click(switchFor('Only part of it'))
    expect(screen.queryByText('Part', { selector: 'dt' })).toBeNull()
  })

  it('warns when files would get the same name, fixes it, and needs at least one video', async () => {
    const plans: DownloadPlan[] = []
    const read: string[] = []
    serverAnswers(READY, {
      onDetails: ({ url }) => {
        read.push(url)
        return json({ detail: { what: 'No details prepared', todo: '', details: '', retry: false } }, 502)
      },
      onLookup: () =>
        json({
          ...FOUND_PLAYLIST,
          entries: [
            { index: 1, title: 'Live: Part 1?', channel: null, duration: 100, url: 'a', available: true },
            { index: 2, title: 'Live: Part 1', channel: null, duration: 100, url: 'b', available: true },
          ],
        }),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [] }, 202)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')
    await screen.findByText('Found a playlist')
    expect(summaryValue('Files')).toBe('2 files')

    const clash = screen.getByRole('alert').textContent
    expect(clash).toContain('Two files would get the same name')
    expect(clash).toContain('Used more than once: "Live Part 1.mp4".')
    expect(screen.getByRole('button', { name: 'Two files would get the same name' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Fix it for me' }))
    expect(screen.queryByText('Two files would get the same name')).toBeNull()

    // The names use only what the playlist's list gives, so no video is read first.
    await user.click(await screen.findByRole('button', { name: 'Download 2 files' }))
    await screen.findByText('Added to the Downloads list.')
    expect(plans[0].items.map((i) => i.name)).toEqual(['01 - Live Part 1', '02 - Live Part 1'])
    expect(read).toEqual([])
    expect(screen.queryByText(/could not read/)).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Clear all' }))
    const button = screen.getByRole('button', { name: 'Pick at least one video' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('shows the yt-dlp command for the curious', async () => {
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onCommand: () => json({ command: 'yt-dlp --embed-metadata -- https://www.youtube.com/watch?v=abc', videos: 1 }),
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await user.click(await screen.findByRole('button', { name: 'Show the yt-dlp command' }))
    expect(await screen.findByText('yt-dlp --embed-metadata -- https://www.youtube.com/watch?v=abc')).toBeTruthy()
  })

  it('says why a download could not start', async () => {
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onDownload: () =>
        json({ detail: { what: 'FrostByte cannot start this download', todo: 'Two files would get the same name.', details: '', retry: false } }, 422),
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await user.click(await screen.findByRole('button', { name: 'Download 1 file' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Two files would get the same name.')
  })
})

const ALBUMS: Found = {
  ...FOUND_PLAYLIST,
  title: 'Late Night Jazz Albums',
  channel: 'Blue Hour Records',
  entries: [
    { index: 1, title: 'Mara Lindqvist Trio - Harbor Lights (Full Album)', channel: 'Blue Hour Records', duration: 100, url: 'a', available: true },
    { index: 2, title: 'MARA LINDQVIST TRIO - Northern Line (Full Album)', channel: 'Blue Hour Records', duration: 100, url: 'b', available: true },
  ],
}

const ALBUM_DETAILS: Record<string, unknown> = {
  a: {
    url: 'a',
    title: 'Mara Lindqvist Trio - Harbor Lights (Full Album)',
    channel: 'Blue Hour Records',
    upload_date: '2024-05-17',
    release_year: null,
    chapters: [
      { title: '01. low tide', start: 0, end: 50 },
      { title: '02. Salt And Brass (Remastered)', start: 50, end: 100 },
    ],
  },
  b: {
    url: 'b',
    title: 'MARA LINDQVIST TRIO - Northern Line (Full Album)',
    channel: 'Blue Hour Records',
    upload_date: '2021-10-02',
    release_year: null,
    chapters: [
      { title: 'Northern Line', start: 0, end: 40 },
      { title: 'Platform Two?', start: 40, end: 100 },
    ],
  },
}

/** The folder and file names in "Your files", without the counts beside them. */
const treeText = () =>
  Array.from(screen.getByRole('group', { name: 'Your files' }).querySelectorAll('.tree-line')).map(
    (l) => (l.querySelector('.row-button') ?? l).textContent,
  )

/** The folder or file in "Your files" whose name has this in it. */
const row = (text: string) =>
  within(screen.getByRole('group', { name: 'Your files' }))
    .getAllByRole('button')
    .find((b) => b.classList.contains('row-button') && b.textContent?.includes(text)) as HTMLElement

/** Opens a file's editor in "Your files", types over a name in its file name, and closes it. */
async function rename(user: ReturnType<typeof userEvent.setup>, label: string, from: string, to: string) {
  await user.click(row(from))
  const box = screen.getByRole('textbox', { name: `${label} in the file name` })
  await user.clear(box)
  await user.type(box, to)
  await user.click(screen.getByRole('button', { name: 'Done' }))
}

/** A link with sound only, like SoundCloud: no picture quality, only sound. */
const SOUND_ONLY = {
  ...MEDIA,
  qualities: [],
  formats: MEDIA.formats.filter((f) => f.kind === 'audio'),
  subtitles: [],
} satisfies Found['media']

const FOUND_TRACK: Found = {
  ...FOUND_VIDEO,
  url: 'https://soundcloud.com/forss/flickermood',
  site: 'Soundcloud',
  title: 'Flickermood',
  channel: 'Forss',
  subtitles: [],
  media: SOUND_ONLY,
  details: { ...FOUND_VIDEO.details!, url: 'https://soundcloud.com/forss/flickermood', title: 'Flickermood', channel: 'Forss' },
}

describe('links with sound only', () => {
  it('calls a sound-only link a track, not a video', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_TRACK) })
    await lookUpLink(FOUND_TRACK.url)
    expect(await screen.findByText('Found a track')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Video/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^One file per track/ }).textContent).toContain('Each track becomes one sound file')
    expect(screen.getByText('This track has no chapters.')).toBeTruthy()
    expect(screen.queryByText(/\bvideos?\b/i, { selector: 'h2, h3, .choice-title, .extra-sub, .eyebrow' })).toBeNull()
  })

  it('calls the items of a sound-only playlist tracks', async () => {
    serverAnswers(READY, { onLookup: () => json({ ...FOUND_PLAYLIST, media: SOUND_ONLY, site: 'Soundcloud' }), onDetails: () => json(FOUND_TRACK.details) })
    await lookUpLink('https://soundcloud.com/forss/sets/demo')
    expect(await screen.findByText('Found a playlist')).toBeTruthy()
    expect(screen.getByText('3 tracks')).toBeTruthy()
    expect(screen.getByRole('heading', { name: /^Which tracks\?/ })).toBeTruthy()
    expect(screen.getByText('Tracks without chapters are saved without them.')).toBeTruthy()
    await waitFor(() => expect(summaryValue('Saving')).toBe('2 tracks · Audio · MP3'))
  })
})

describe('splitting and naming', () => {
  it('turns an album playlist into Artist / Album / 01 - Song with tags', async () => {
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () => json(ALBUMS),
      onDetails: ({ url }) => json(ALBUM_DETAILS[url]),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [job({ id: 'x', state: 'waiting' })] }, 202)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')
    await screen.findByText('Found a playlist')
    await user.click(screen.getByRole('button', { name: /^Audio only/ }))
    await user.click(screen.getByRole('button', { name: /^One file per chapter/ }))

    // The videos' chapters are read for the names.
    await waitFor(() => expect(treeText()).toContain('01 - low tide.mp3'))
    expect(treeText()).toEqual([
      'C:\\Users\\me\\Downloads',
      'Mara Lindqvist Trio',
      'Harbor Lights',
      '01 - low tide.mp3',
      '02 - Salt And Brass (Remastered).mp3',
      'MARA LINDQVIST TRIO',
      'Northern Line',
      '01 - Northern Line.mp3',
      '02 - Platform Two.mp3',
    ])
    expect(summaryValue('Files')).toBe('4 songs')

    // One artist, two spellings: one tap puts both albums in one folder.
    await user.click(screen.getByRole('button', { name: 'Use "Mara Lindqvist Trio" for both' }))
    expect(screen.queryByText('One artist, two spellings')).toBeNull()

    // A clean-up applies everywhere; a name typed by hand wins.
    await user.click(screen.getByRole('button', { name: /^Remove text in brackets/ }))
    expect(treeText()).toContain('02 - Salt And Brass.mp3')
    await rename(user, 'Song', 'Salt And Brass', 'Salt and Brass')
    expect(screen.queryByRole('group', { name: /^Edit / })).toBeNull()
    const renamed = row('Salt and Brass')
    expect(renamed.textContent).toBe('02 - Salt and Brass.mp3')
    expect(renamed.querySelector('.name-changed')?.textContent).toBe('Salt and Brass')
    expect(renamed.parentElement?.textContent).toContain('Changed')
    expect(screen.getByRole('button', { name: 'Put every name back' })).toBeTruthy()

    // A song's editor: the details inside it follow the names.
    await user.click(renamed)
    const editor = screen.getByRole('group', { name: 'Edit 02 - Salt and Brass.mp3' })
    expect((within(editor).getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Salt and Brass')
    const player = within(editor).getByRole('group', { name: 'What your player will show' })
    expect(player.textContent).toContain('Salt and Brass')
    expect(player.textContent).toContain('Track 2 of 2 · 2024')

    // A song has its own artist, so "feat." on one leaves the album artist and the others as they are.
    await user.type(within(editor).getByRole('textbox', { name: 'Artist' }), ' feat. Ines')
    expect(within(editor).getByText(/Only inside the file. The name is "Mara Lindqvist Trio"./)).toBeTruthy()

    // The album is every song's: a change here changes them all, and not the folders.
    const shared = within(editor).getByRole('group', { name: 'Same for the whole album' })
    expect(shared.textContent).toContain('Same for all 2 songs in "Harbor Lights": a change here changes them all')
    expect(within(shared).getByText('Same as the artist')).toBeTruthy()
    const album = within(shared).getByRole('textbox', { name: 'Album' })
    await user.clear(album)
    await user.type(album, 'Harbor Lights (Deluxe)')
    expect(within(shared).getByText(/Only inside the file. The name is "Harbor Lights"./)).toBeTruthy()
    expect(treeText()[2]).toBe('Harbor Lights')

    // Previous goes to the song before, which has the album too, and its own artist.
    await user.click(within(editor).getByRole('button', { name: /Previous/ }))
    const before = screen.getByRole('group', { name: 'Edit 01 - low tide.mp3' })
    expect((within(before).getByRole('textbox', { name: 'Album' }) as HTMLInputElement).value).toBe('Harbor Lights (Deluxe)')
    expect((within(before).getByRole('textbox', { name: 'Artist' }) as HTMLInputElement).value).toBe('Mara Lindqvist Trio')
    await user.click(within(before).getByRole('button', { name: 'Done' }))

    await user.click(screen.getByRole('button', { name: 'Download 4 songs' }))
    await screen.findByText('Added to the Downloads list.')
    const [first, other] = plans[0].items
    expect(first.chapters.map((c) => [...c.folders, c.name].join('/'))).toEqual([
      'Mara Lindqvist Trio/Harbor Lights/01 - low tide',
      'Mara Lindqvist Trio/Harbor Lights/02 - Salt and Brass',
    ])
    expect(first.chapters[1]).toMatchObject({
      start: 50,
      end: 100,
      tags: {
        title: 'Salt and Brass',
        artist: 'Mara Lindqvist Trio feat. Ines',
        album: 'Harbor Lights (Deluxe)',
        album_artist: 'Mara Lindqvist Trio',
        track: 2,
        tracks: 2,
        year: '2024',
      },
    })
    expect(first.chapters[0].tags).toMatchObject({ artist: 'Mara Lindqvist Trio', album: 'Harbor Lights (Deluxe)' })
    expect(other.chapters[1].folders).toEqual(['Mara Lindqvist Trio', 'Northern Line'])
    expect(other.chapters[1].tags?.title).toBe('Platform Two?') // tags keep what names cannot
  })

  it('builds folders and names from pieces', async () => {
    serverAnswers(READY, {
      onLookup: () =>
        json({
          ...FOUND_VIDEO,
          details: {
            ...FOUND_VIDEO.details,
            chapters: [
              { title: '1. The plan', start: 0, end: 60 },
              { title: '2. Stripping the old paint', start: 60, end: 120 },
            ],
          },
        }),
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await user.click(await screen.findByRole('button', { name: /^One file per chapter/ }))
    expect(screen.getByRole('button', { name: 'Channel / Title / 01 - Chapter title' }).getAttribute('aria-pressed')).toBe('true')

    await user.click(screen.getByRole('button', { name: '+ Add a folder' }))
    await user.click(screen.getByRole('button', { name: /^\+ Year/ }))
    await user.click(screen.getByRole('button', { name: 'Remove Channel from Folder 1' }))
    expect(screen.getByText(/^Empty, so this folder is skipped./)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^Underscore/ }))
    expect(treeText()).toEqual([
      'C:\\Users\\me\\Downloads',
      'Restoring a 1968 Wooden Sailboat',
      '2026',
      '01_The plan.mp4',
      '02_Stripping the old paint.mp4',
    ])

    // The arrow keys move folders and pieces, as dragging does.
    screen.getByRole('button', { name: /^Move Folder 3/ }).focus()
    await user.keyboard('{ArrowUp}')
    expect(treeText()[1]).toBe('2026')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Move Folder 2/ }))
    screen.getByRole('button', { name: /^Chapter number in File name/ }).focus()
    await user.keyboard('{ArrowRight}')
    expect(treeText()[3]).toBe('The plan_01.mp4')
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('button', { name: /^Chapter number in Folder 3/ })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^One file per video/ }))
    expect(treeText()).toEqual(['C:\\Users\\me\\Downloads', 'Restoring a 1968 Wooden Sailboat.mp4'])
  })

  it("names a playlist from its list, and reads each video only while the names need it", async () => {
    const read: string[] = []
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () => json(ALBUMS),
      onDetails: ({ url }) => {
        read.push(url)
        return json(ALBUM_DETAILS[url])
      },
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [] }, 202)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')
    await screen.findByText('Found a playlist')

    // Titles and places come with the playlist: nothing is read, and Download is ready at once.
    expect((screen.getByRole('button', { name: 'Download 2 files' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(/Reading the videos/)).toBeNull()
    expect(read).toEqual([])

    // A year in the names is not in the list: each video is read for it before Download.
    await user.click(screen.getByRole('button', { name: '+ Add a folder' }))
    await user.click(screen.getByRole('button', { name: /^\+ Year/ }))
    await waitFor(() => expect(treeText()).toContain('2021'))
    expect(read).toEqual(['a', 'b'])
    expect(treeText()).toContain('2024')
    await user.click(screen.getByRole('button', { name: 'Download 2 files' }))
    await screen.findByText('Added to the Downloads list.')
    expect(plans[0].items.map((i) => i.folders)).toEqual([['2024'], ['2021']])
  })

  it('shows a long list a folder at a time: the first 7 files, all of them, found by name, or folded shut', async () => {
    const plans: DownloadPlan[] = []
    const entries = Array.from({ length: 24 }, (_, i) => ({
      index: i + 1,
      title: `Episode ${i + 1}`,
      channel: null,
      duration: 100,
      url: `v${i + 1}`,
      available: true,
    }))
    serverAnswers(READY, {
      onLookup: () => json({ ...FOUND_PLAYLIST, entries }),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [] }, 202)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')
    await screen.findByText('Found a playlist')
    const tree = screen.getByRole('group', { name: 'Your files' })
    const files = () => treeText().filter((t) => t?.startsWith('Episode'))
    expect(files()).toHaveLength(7)
    await user.click(within(tree).getByRole('button', { name: 'Show all 24 files' }))
    expect(files()).toHaveLength(24)
    await user.click(within(tree).getByRole('button', { name: 'Show fewer' }))
    expect(files()).toHaveLength(7)

    // Next goes past the first few, and the open file stays in the list.
    await user.click(row('Episode 7.mp4'))
    await user.click(screen.getByRole('button', { name: /Next/ }))
    expect(screen.getByRole('group', { name: 'Edit Episode 8.mp4' })).toBeTruthy()
    expect(files()).toHaveLength(8)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(files()).toHaveLength(7)

    // Past 20 files, a box finds one by name, and says where it is.
    await user.type(screen.getByRole('searchbox', { name: 'Find a file' }), 'episode 2')
    expect(files()).toEqual(['Episode 2.mp4', 'Episode 20.mp4', 'Episode 21.mp4', 'Episode 22.mp4', 'Episode 23.mp4', 'Episode 24.mp4'])
    await user.type(screen.getByRole('searchbox', { name: 'Find a file' }), '5')
    expect(within(tree).getByText('No file name has "episode 25" in it.')).toBeTruthy()
    await user.clear(screen.getByRole('searchbox', { name: 'Find a file' }))

    // A folder folds shut and opens again.
    await user.click(screen.getByRole('button', { name: '+ Add a folder' }))
    await user.click(screen.getByRole('button', { name: /^\+ Playlist/ }))
    expect(treeText()[1]).toBe('Late Night Jazz Albums')
    await user.click(within(tree).getByRole('button', { name: 'Fold Late Night Jazz Albums' }))
    expect(files()).toHaveLength(0)
    await user.click(within(tree).getByRole('button', { name: 'Open Late Night Jazz Albums' }))
    expect(files()).toHaveLength(7)

    // A folder's editor sets a detail for every file inside it.
    await user.click(row('Late Night Jazz Albums'))
    const folder = screen.getByRole('group', { name: 'Edit the folder Late Night Jazz Albums' })
    expect(within(folder).getByText('This folder\'s name comes from the link and stays as it is.')).toBeTruthy()
    const everyFile = within(folder).getByRole('group', { name: 'For all 24 files' })
    await user.type(within(everyFile).getByRole('textbox', { name: 'Genre' }), 'Jazz')
    expect(within(everyFile).getByRole('button', { name: 'Undo Genre' })).toBeTruthy()
    await user.click(within(folder).getByRole('button', { name: 'Done' }))
    expect(within(tree).getAllByText('Changed')).toHaveLength(7)
    await user.click(screen.getByRole('button', { name: 'Download 24 files' }))
    await waitFor(() => expect(plans).toHaveLength(1))
    expect(plans[0].items.map((i) => i.tags?.genre)).toEqual(Array(24).fill('Jazz'))
  })

  it('says plainly why reading many videos takes a while, and stops once the names no longer need it', async () => {
    const read: string[] = []
    const entries = Array.from({ length: 60 }, (_, i) => ({
      index: i + 1,
      title: `Episode ${i + 1}`,
      channel: null,
      duration: 100,
      url: `v${i + 1}`,
      available: true,
    }))
    serverAnswers(READY, {
      onLookup: () => json({ ...FOUND_PLAYLIST, entries }),
      // The site is slow to answer: no video is read yet.
      onDetails: ({ url }) => {
        read.push(url)
        return new Promise<Response>(() => {})
      },
    })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')
    await screen.findByText('Found a playlist')
    expect((screen.getByRole('button', { name: 'Download 60 files' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(/takes a while/)).toBeNull()

    await user.click(screen.getByRole('button', { name: '+ Add a folder' }))
    await user.click(screen.getByRole('button', { name: /^\+ Year/ }))
    const button = screen.getByRole('button', { name: 'Reading the videos… 0 of 60' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByText('Reading the videos: 0 of 60')).toBeTruthy()
    // Said in step 3 and in "Ready to go".
    const notes = screen.getAllByText(/^Your names use each video's year, which the playlist's list leaves out/)
    expect(notes).toHaveLength(2)
    expect(notes[0].textContent).toContain('looks up all 60 videos on the site first, 3 at a time. That takes a while')
    expect(notes[0].textContent).toContain('take the year out of the names in step 3')
    expect(read).toEqual(['v1', 'v2', 'v3'])

    // Without the year, the videos still waiting are not read, and Download is ready again.
    await user.click(screen.getByRole('button', { name: 'Remove Year from Folder 1' }))
    expect((screen.getByRole('button', { name: 'Download 60 files' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(/takes a while/)).toBeNull()
    expect(read).toEqual(['v1', 'v2', 'v3'])
  })

  it('offers no chapter split for a video without chapters', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    await lookUpLink('https://www.youtube.com/watch?v=abc')
    const split = (await screen.findByRole('button', { name: /^One file per chapter/ })) as HTMLButtonElement
    expect(split.disabled).toBe(true)
    expect(split.textContent).toContain('Not available: this link has no chapters')
  })

  it('uses a remembered chapter layout as one file per video when the link has no chapters', async () => {
    const memory = freshMemory()
    memory.setup = { ...memory.setup, quality: '1080', split: true, folders: [], file: ['track', 'song', 'quality'] }
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    await lookUpLink('https://www.youtube.com/watch?v=abc')

    expect(pressed(await screen.findByRole('button', { name: /^One file per video/ }))).toBe(true)
    expect(pressed(screen.getByRole('button', { name: /^One file per chapter/ }))).toBe(false)
    expect(screen.getByRole('button', { name: 'Remove Title from File name' })).toBeTruthy()
    expect(treeText()).toEqual(['C:\\Users\\me\\Downloads', 'Restoring a 1968 Wooden Sailboat - 1080p.mp4'])
    expect(summaryValue('First file')).toBe('C:\\Users\\me\\Downloads\\Restoring a 1968 Wooden Sailboat - 1080p.mp4')
    // Nothing was changed, so the next link with chapters still gets one file per chapter.
    expect(memory.setup.split).toBe(true)
  })

  it('keeps its own setup while a link is open, and takes the newest with the next link', async () => {
    const memory = freshMemory()
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')
    expect(summaryValue('First file')).toBe('C:\\Users\\me\\Downloads\\Restoring a 1968 Wooden Sailboat.mp4')

    // Another window saves a different setup, then this window comes back into focus.
    memory.setup = { ...memory.setup, file: ['date', 'title'] }
    window.dispatchEvent(new Event('focus'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(treeText()).toEqual(['C:\\Users\\me\\Downloads', 'Restoring a 1968 Wooden Sailboat.mp4'])

    // A new link starts from the setup saved last.
    const box = await screen.findByRole('textbox', { name: 'Video or playlist link' })
    await user.clear(box)
    await user.type(box, 'https://www.youtube.com/watch?v=def')
    await user.click(screen.getByRole('button', { name: 'Look it up' }))
    await waitFor(() =>
      expect(summaryValue('First file')).toBe('C:\\Users\\me\\Downloads\\2026-03-14 - Restoring a 1968 Wooden Sailboat.mp4'),
    )
  })

  it("renames a file in its editor, and keeps the details inside it apart from its name", async () => {
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [] }, 202)
      },
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')
    const tree = screen.getByRole('group', { name: 'Your files' })
    await user.click(row('Restoring a 1968 Wooden Sailboat'))
    const editor = screen.getByRole('group', { name: 'Edit Restoring a 1968 Wooden Sailboat.mp4' })
    const field = (name: string) => within(editor).getByRole('textbox', { name }) as HTMLInputElement

    // The name changes as it is typed. The title keeps what a file name cannot.
    const name = within(editor).getByRole('textbox', { name: 'Title in the file name' })
    await user.clear(name)
    await user.type(name, 'Sailboat: Part 1')
    expect(treeText()[1]).toBe('Sailboat Part 1.mp4')
    expect(within(editor).getByText('C:\\Users\\me\\Downloads\\Sailboat Part 1.mp4')).toBeTruthy()
    expect(field('Title').value).toBe('Sailboat: Part 1')
    expect(field('Artist').value).toBe('Harbor Light Workshop')
    expect(field('Year').value).toBe('2026')
    expect(field('Genre').value).toBe('')

    // Each detail says where it comes from.
    expect(within(editor).getByText('Same as the name')).toBeTruthy()
    expect(within(editor).getByText('From the channel')).toBeTruthy()
    expect(within(editor).getByText('From the upload date')).toBeTruthy()
    expect(within(editor).getByText('Empty: the site gives none')).toBeTruthy()

    // Typed over, a detail only changes what the player shows.
    await user.clear(field('Artist'))
    await user.type(field('Artist'), 'Harbor Light')
    expect(within(editor).getByRole('button', { name: 'Undo Artist' })).toBeTruthy()
    expect(within(editor).getByRole('group', { name: 'What your player will show' }).textContent).toContain('Harbor Light')

    // More details: the link is the comment, and the description can be written over.
    await user.click(within(editor).getByRole('button', { name: 'More details (comment, description)' }))
    expect(field('Comment').value).toBe(FOUND_VIDEO.url)
    expect(within(editor).getByText('The link it came from')).toBeTruthy()
    await user.type(field('Description'), 'Part one of the restoration.')
    expect(treeText()[1]).toBe('Sailboat Part 1.mp4')
    await user.click(within(editor).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('group', { name: /^Edit / })).toBeNull()
    expect(within(tree).getByText('Changed')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    await waitFor(() => expect(plans).toHaveLength(1))
    expect(plans[0].items[0]).toMatchObject({
      name: 'Sailboat Part 1',
      tags: { title: 'Sailboat: Part 1', artist: 'Harbor Light', year: '2026', description: 'Part one of the restoration.' },
    })
    // The link and genre are left for yt-dlp, which writes them itself.
    expect(plans[0].items[0].tags?.comment).toBeUndefined()
    expect(plans[0].items[0].tags?.genre).toBeUndefined()

    // Undo, and the name as it was.
    await user.click(row('Sailboat Part 1'))
    const again = screen.getByRole('group', { name: 'Edit Sailboat Part 1.mp4' })
    await user.click(within(again).getByRole('button', { name: 'Undo Artist' }))
    expect((within(again).getByRole('textbox', { name: 'Artist' }) as HTMLInputElement).value).toBe('Harbor Light Workshop')
    await user.click(within(again).getByRole('button', { name: 'Use "Restoring a 1968 Wooden Sailboat"' }))
    expect(treeText()[1]).toBe('Restoring a 1968 Wooden Sailboat.mp4')

    // Off in step 2, only the names are saved: the editor says so, and turns it back on.
    await user.click(screen.getByRole('switch', { name: 'Details inside the file (metadata)' }))
    expect(within(again).queryByRole('textbox', { name: 'Artist' })).toBeNull()
    expect(within(again).getByText(/^Off in step 2: only the folder and file names are saved/)).toBeTruthy()
    expect(summaryValue('Metadata')).toBe('Off')
    await user.click(within(again).getByRole('button', { name: 'Turn it on' }))
    expect(summaryValue('Metadata')).toBe('On')

    // Escape closes the editor and goes back to the file it was for.
    await user.click(within(again).getByRole('textbox', { name: 'Title' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: /^Edit / })).toBeNull()
    expect(document.activeElement).toBe(row('Restoring a 1968 Wooden Sailboat'))
  })
})

describe('clearing what FrostByte keeps', () => {
  const report = (over: Partial<DataReport> = {}): DataReport => ({
    local: true,
    downloads: 12,
    saved: 340,
    settings: true,
    places: 0,
    phones: true,
    log: 15_000,
    ...over,
  })

  it('clears only what was ticked, after asking once more', async () => {
    const data = { report: report(), cleared: [] as DataKind[][] }
    serverAnswers(READY, { data })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const section = await screen.findByRole('group', { name: 'Clear what FrostByte keeps' })
    expect(within(section).getByText(/^12 finished or failed downloads on the Downloads list/)).toBeTruthy()
    expect(within(section).getByText(/^340 files\. FrostByte then no longer knows/)).toBeTruthy()
    // Nothing to clear: off.
    const places = within(section).getByRole('checkbox', { name: /^Save locations/ }) as HTMLInputElement
    expect(places.disabled).toBe(true)
    expect(within(section).getByText('Nothing kept.')).toBeTruthy()

    const clear = within(section).getByRole('button', { name: 'Clear…' }) as HTMLButtonElement
    expect(clear.disabled).toBe(true)
    await user.click(within(section).getByRole('checkbox', { name: /^Download history/ }))
    await user.click(within(section).getByRole('checkbox', { name: /^Log/ }))
    await user.click(within(section).getByRole('button', { name: 'Clear 2 things…' }))
    const ask = within(section).getByRole('alertdialog')
    expect(ask.textContent).toContain('Clear download history, log?')
    expect(ask.textContent).toContain('This cannot be undone.')
    expect(data.cleared).toEqual([]) // not yet

    await user.click(within(ask).getByRole('button', { name: 'Yes, clear' }))
    expect(await within(section).findByText('Cleared: download history, log.')).toBeTruthy()
    expect(data.cleared).toEqual([['downloads', 'log']])
    expect((within(section).getByRole('checkbox', { name: /^Download history/ }) as HTMLInputElement).disabled).toBe(true)
  })

  it('ticks everything at once, and Cancel clears nothing', async () => {
    const data = { report: report(), cleared: [] as DataKind[][] }
    serverAnswers(READY, { data })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const section = await screen.findByRole('group', { name: 'Clear what FrostByte keeps' })
    await user.click(within(section).getByRole('button', { name: 'Tick everything' }))
    await user.click(within(section).getByRole('button', { name: 'Clear 5 things…' }))
    await user.click(within(section).getByRole('button', { name: 'Cancel' }))
    expect(within(section).queryByRole('alertdialog')).toBeNull()
    expect(data.cleared).toEqual([])
  })

  it('leaves phone access to the computer', async () => {
    const data = { report: report({ local: false }), cleared: [] as DataKind[][] }
    serverAnswers(READY, { data })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const section = await screen.findByRole('group', { name: 'Clear what FrostByte keeps' })
    const phones = within(section).getByRole('checkbox', { name: /^Phones and tablets/ }) as HTMLInputElement
    expect(phones.disabled).toBe(true)
    expect(within(section).getByText('Only on the computer FrostByte runs on.')).toBeTruthy()
  })
})

describe('files already there', () => {
  const NAME = 'Restoring a 1968 Wooden Sailboat'
  const savedAt = new Date(2026, 11, 3, 12).getTime() / 1000
  // In this device's own way of writing dates, as the screen shows them.
  const day = new Date(savedAt * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })

  function inTheWay(plans: DownloadPlan[], checks: FileCheck[]) {
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onCheck: () => json({ files: checks }),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [job({})] }, 202)
      },
    })
  }

  it('waits for Replace, Keep both or Skip, and sends what was chosen', async () => {
    const plans: DownloadPlan[] = []
    inTheWay(plans, [
      {
        item: 0,
        chapter: null,
        title: NAME,
        file: `${NAME}.mp4`,
        there: true,
        free_name: `${NAME} (2)`,
        earlier: [{ file: `C:\\Users\\me\\Downloads\\${NAME}.mp4`, saved_at: savedAt }],
      },
    ])
    const user = await lookUpLink(FOUND_VIDEO.url)
    const button = await screen.findByRole('button', { name: 'Choose what to do with the file already there' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('A file with this name is already there')).toBeTruthy()
    expect(screen.getByText(`Saved ${day} to C:\\Users\\me\\Downloads\\${NAME}.mp4.`)).toBeTruthy()
    const picks = screen.getByRole('group', { name: `What to do with ${NAME}.mp4` })

    // Keep both: the new one gets the free name.
    await user.click(within(picks).getByRole('button', { name: 'Keep both' }))
    expect(screen.getByText(`The new one is saved as “${NAME} (2).mp4”.`)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    await screen.findByText('Added to the Downloads list.')
    expect(plans[0].items[0]).toMatchObject({ name: `${NAME} (2)` })
    expect(plans[0].items[0].replace).toBeUndefined()

    // Replace: same name, and the server may overwrite it.
    await user.click(within(picks).getByRole('button', { name: 'Replace' }))
    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    await waitFor(() => expect(plans).toHaveLength(2))
    expect(plans[1].items[0]).toMatchObject({ name: NAME, replace: true })

    // Skip: nothing left to send.
    await user.click(within(picks).getByRole('button', { name: 'Skip' }))
    expect((screen.getByRole('button', { name: 'Every file is skipped' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('tells about a link saved before, and downloads it again unless skipped', async () => {
    const plans: DownloadPlan[] = []
    inTheWay(plans, [
      {
        item: 0,
        chapter: null,
        title: NAME,
        file: `${NAME}.mp4`,
        there: false,
        free_name: null,
        earlier: [{ file: `D:\\Old\\${NAME}.mp4`, saved_at: savedAt }],
      },
    ])
    const user = await lookUpLink(FOUND_VIDEO.url)
    expect(await screen.findByText('Saved before')).toBeTruthy()
    expect(screen.getByText(`Saved ${day} to D:\\Old\\${NAME}.mp4.`)).toBeTruthy()
    const again = screen.getByRole('group', { name: `Download ${NAME} again?` })
    expect(pressed(within(again).getByRole('button', { name: 'Download again' }))).toBe(true)
    await user.click(within(again).getByRole('button', { name: 'Skip' }))
    expect(screen.getByRole('button', { name: 'Every file is skipped' })).toBeTruthy()
    await user.click(within(again).getByRole('button', { name: 'Download again' }))
    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    await waitFor(() => expect(plans).toHaveLength(1))
    expect(plans[0].items[0]).toMatchObject({ name: NAME })
  })
})

describe('the Downloads list', () => {
  it('shows progress, saved files and failures in plain words', async () => {
    const downloads = [
      job({ id: 'a', title: 'Done one', state: 'done', percent: 100, file: 'C:\\Users\\me\\Downloads\\Done one.mp4' }),
      job({ id: 'b', title: 'Going one', state: 'downloading', percent: 42.4, eta: 65, speed: 2_400_000 }),
      job({ id: 'c', title: 'Finishing one', state: 'finishing', step: 'EmbedThumbnail' }),
      job({
        id: 'd',
        title: 'Broken one',
        state: 'failed',
        problem: { what: 'That video is no longer available', todo: 'Check the link.', details: 'ERROR: Video unavailable', retry: false },
      }),
    ]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Downloads' })).toBeTruthy()
    expect(screen.getByText('Saved')).toBeTruthy()
    expect(screen.getByText('Video · Best quality · MP4 · C:\\Users\\me\\Downloads\\Done one.mp4')).toBeTruthy()
    expect(screen.getByText('42% · 1 min left')).toBeTruthy()
    expect(screen.getByText('Video · Best quality · MP4 · 2 MB/s')).toBeTruthy()
    expect(screen.getByText('Video · Best quality · MP4 · Adding the cover picture')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: 'Going one' }).getAttribute('aria-valuenow')).toBe('42')

    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('That video is no longer available')
    expect(alert.textContent).toContain('What to do: Check the link.')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull() // retrying cannot help here
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(screen.getByText('ERROR: Video unavailable')).toBeTruthy()

    // The header points at the failure.
    expect(screen.getByRole('button', { name: '1 download failed' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.queryByText('Broken one')).toBeNull()
    expect(screen.queryByRole('button', { name: '1 download failed' })).toBeNull()
  })

  it('tries a failed download again', async () => {
    const downloads = [
      job({
        id: 'x',
        title: 'Flaky one',
        state: 'failed',
        problem: { what: 'The connection dropped', todo: 'Check this computer is online, then try again.', details: '', retry: true },
      }),
    ]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Waiting')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows a paused download, when it tries again by itself, and lets it try now', async () => {
    const at = new Date(2026, 11, 5, 15, 42).getTime() / 1000
    const downloads = [
      job({
        id: 'p',
        title: 'Busy one',
        state: 'waiting',
        retry_at: at,
        retries: 1,
        problem: {
          what: 'The site says FrostByte is asking too often',
          todo: 'Wait a few minutes, then try again.',
          details: 'ERROR: HTTP Error 429: Too Many Requests',
          retry: true,
          wait: 'slow',
        },
      }),
    ]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    const box = await screen.findByRole('status')
    expect(screen.getByText('Paused')).toBeTruthy()
    expect(box.textContent).toContain('Paused: the site asked FrostByte to slow down')
    const time = new Date(at * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    expect(box.textContent).toContain(`tries again by itself at ${time} (try 1 of 3)`)
    expect(screen.queryByRole('alert')).toBeNull() // not a failure
    expect(screen.queryByRole('button', { name: /download failed/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Try now' }))
    expect(await screen.findByText('Waiting')).toBeTruthy()
    expect(screen.queryByText(/Paused:/)).toBeNull()
  })

  it('shows a download waiting for room on a full drive', async () => {
    const downloads = [
      job({
        id: 'r',
        title: 'Big one',
        state: 'waiting',
        retry_at: Date.now() / 1000 + 60,
        problem: {
          what: 'Waiting for room on C:',
          todo: 'C: is almost full, so FrostByte paused before this download. Empty the Recycle Bin, or move or delete files you no longer need, and it carries on by itself.',
          details: '',
          retry: true,
          wait: 'space',
        },
      }),
    ]
    serverAnswers(READY, { downloads })
    render(<App />)
    const box = await screen.findByRole('status')
    expect(box.textContent).toContain('Waiting for room on C:')
    expect(box.textContent).toContain('it carries on by itself. The downloads after it wait too.')
    expect(box.textContent).not.toContain('try 0 of 3')
  })

  it('lists what runs and waits in the order it goes, then what finished, newest first', async () => {
    const downloads = [
      job({ id: 'a', title: 'Old saved', state: 'done', percent: 100 }),
      job({ id: 'b', title: 'New saved', state: 'done', percent: 100 }),
      job({ id: 'c', title: 'Second in line' }),
      job({ id: 'd', title: 'Third in line' }),
      job({ id: 'e', title: 'Running one', state: 'downloading', percent: 10 }),
    ]
    serverAnswers(READY, { downloads })
    render(<App />)
    await screen.findByText('Running one')
    const titles = [...document.querySelectorAll('.download-title')].map((title) => title.textContent)
    expect(titles).toEqual(['Running one', 'Second in line', 'Third in line', 'New saved', 'Old saved'])
  })

  it('pauses and resumes everything', async () => {
    const downloads = [job({ id: 'a', title: 'Running one', state: 'downloading', percent: 10 }), job({ id: 'b', title: 'Next one' })]
    const fetchMock = serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Pause all' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/downloads/queue', expect.objectContaining({ method: 'PUT', body: '{"paused":true}' }))
    expect(await screen.findByText(/^Downloads are paused\. Nothing starts until you press Resume all/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Resume all' }))
    await waitFor(() => expect(screen.queryByText(/^Downloads are paused/)).toBeNull())
    expect(screen.getByRole('button', { name: 'Pause all' })).toBeTruthy()
  })

  it('cancels every download that has not finished, after asking', async () => {
    const failure = { what: 'The site said no', todo: 'Try again later.', details: '', retry: true }
    const downloads = [
      job({ id: 'a', title: 'Saved one', state: 'done', percent: 100, file: 'C:\\a.mp4' }),
      job({ id: 'b', title: 'Broken one', state: 'failed', problem: failure }),
      job({ id: 'c', title: 'Running one', state: 'downloading', percent: 10 }),
      job({ id: 'd', title: 'Next one' }),
      job({ id: 'e', title: 'Paused one', held: true }),
    ]
    const fetchMock = serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Cancel all' }))
    const asking = screen.getByRole('group', { name: 'Cancel all downloads?' })
    expect(within(asking).getByText(/^Cancel all 3 downloads that have not finished\? They come off the list/)).toBeTruthy()

    // Keep them changes nothing.
    await user.click(within(asking).getByRole('button', { name: 'Keep them' }))
    expect(screen.queryByRole('group', { name: 'Cancel all downloads?' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/downloads/cancel', expect.anything())

    await user.click(screen.getByRole('button', { name: 'Cancel all' }))
    await user.click(screen.getByRole('button', { name: 'Cancel all 3' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/downloads/cancel', expect.objectContaining({ method: 'POST' }))
    // Saved and failed ones stay, and there is nothing left to cancel.
    await waitFor(() => expect(screen.queryByText('Running one')).toBeNull())
    expect([...document.querySelectorAll('.download-title')].map((title) => title.textContent)).toEqual(['Broken one', 'Saved one'])
    expect(screen.queryByRole('button', { name: 'Cancel all' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Cancel all downloads?' })).toBeNull()
  })

  it('pauses one download, and it waits until resumed', async () => {
    const downloads = [job({ id: 'a', title: 'Running one', state: 'downloading', percent: 10 }), job({ id: 'b', title: 'Next one' })]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Pause: Next one' }))
    expect(await screen.findByRole('button', { name: 'Resume: Next one' })).toBeTruthy()
    expect(screen.getByText('Paused')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Resume: Next one' }))
    expect(await screen.findByRole('button', { name: 'Pause: Next one' })).toBeTruthy()
    expect(screen.getByText('Waiting')).toBeTruthy()
    // A running one can be paused too; one that is finishing or finished cannot.
    expect(screen.getByRole('button', { name: 'Pause: Running one' })).toBeTruthy()
  })

  it('moves a waiting download up, down, or to the front', async () => {
    const downloads = [job({ id: 'a', title: 'First' }), job({ id: 'b', title: 'Second' }), job({ id: 'c', title: 'Third' })]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    const order = () => [...document.querySelectorAll('.download-title')].map((title) => title.textContent)
    await screen.findByText('Third')
    // The first cannot go up or next, and the last cannot go down.
    expect(screen.queryByRole('button', { name: 'Move up: First' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Download next: First' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Move down: Third' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Download next: Third' }))
    await waitFor(() => expect(order()).toEqual(['Third', 'First', 'Second']))
    await user.click(screen.getByRole('button', { name: 'Move down: Third' }))
    await waitFor(() => expect(order()).toEqual(['First', 'Third', 'Second']))
    await user.click(screen.getByRole('button', { name: 'Move up: Second' }))
    await waitFor(() => expect(order()).toEqual(['First', 'Second', 'Third']))
  })

  it('clears finished downloads and keeps the rest', async () => {
    const downloads = [
      job({ id: 'a', title: 'Done one', state: 'done', percent: 100, file: 'C:\\Music\\Done one.mp3' }),
      job({ id: 'b', title: 'Done two', state: 'done', percent: 100, file: 'C:\\Music\\Done two.mp3' }),
      job({ id: 'c', title: 'Next one' }),
    ]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: /^Clear finished: take 2 saved downloads off the list/ }))
    await waitFor(() => expect(screen.queryByText('Done one')).toBeNull())
    expect(screen.queryByText('Done two')).toBeNull()
    expect(screen.getByText('Next one')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Clear finished/ })).toBeNull()
  })

  it('shows a saved file in its folder on the computer, and not from a phone', async () => {
    const downloads = [
      job({ id: 'a', title: 'Done one', state: 'done', percent: 100, file: 'C:\\Music\\Done one.mp3' }),
      job({ id: 'b', title: 'Next one' }),
    ]
    const shown: string[] = []
    serverAnswers(READY, { downloads, shown })
    const user = userEvent.setup()
    const first = render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Show in folder: Done one' }))
    await waitFor(() => expect(shown).toEqual(['a']))
    // Only a saved download has a file to show.
    expect(screen.queryByRole('button', { name: 'Show in folder: Next one' })).toBeNull()
    // Open starts it in the computer's own app.
    await user.click(screen.getByRole('button', { name: 'Open: Done one' }))
    await waitFor(() => expect(shown).toEqual(['a', 'open a']))
    expect(screen.queryByRole('button', { name: 'Open: Next one' })).toBeNull()
    first.unmount()

    serverAnswers({ ...READY, here: false }, { downloads })
    render(<App />)
    await screen.findByText('Done one')
    expect(screen.queryByRole('button', { name: /^Show in folder/ })).toBeNull()
    // On a phone, Open is a link to the file itself, to play or keep.
    expect(screen.getByRole('link', { name: 'Open: Done one' }).getAttribute('href')).toBe('/api/downloads/a/file')
  })

  it('leaves Open out for a video split into several files', async () => {
    const downloads = [job({ id: 'a', title: 'Album', state: 'done', percent: 100, file: 'C:\\Music\\Album\\01.mp3', files: 8 })]
    serverAnswers(READY, { downloads })
    render(<App />)
    await screen.findByRole('button', { name: 'Show in folder: Album' })
    expect(screen.queryByRole('button', { name: 'Open: Album' })).toBeNull()
  })

  it('filters a long list by what is in progress, failed or saved', async () => {
    const failure = { what: 'The site said no', todo: 'Try again later.', details: '', retry: true }
    const downloads = [
      ...Array.from({ length: 8 }, (_, i) => job({ id: `d${i}`, title: `Saved ${i}`, state: 'done', percent: 100 })),
      job({ id: 'f1', title: 'Broken one', state: 'failed', problem: failure }),
      job({ id: 'w1', title: 'Waiting one' }),
      job({ id: 'w2', title: 'Another waiting one' }),
    ]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    const filters = await screen.findByRole('group', { name: 'Show' })
    expect(within(filters).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All 11',
      'In progress 2',
      'Failed 1',
      'Saved 8',
    ])
    await user.click(within(filters).getByRole('button', { name: 'Failed 1' }))
    const list = () => within(document.querySelector('.download-list') as HTMLElement).getAllByRole('progressbar').map((bar) => bar.getAttribute('aria-label'))
    expect(list()).toEqual(['Broken one'])
    await user.click(within(filters).getByRole('button', { name: 'In progress 2' }))
    expect(list()).toEqual(['Waiting one', 'Another waiting one']) // in the order they go

    // Once the failed one is tried again and gone, the list is short and shows everything.
    await user.click(within(filters).getByRole('button', { name: 'Failed 1' }))
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Show' })).toBeNull())
    expect(list()).toHaveLength(5)
    expect(screen.getByRole('button', { name: 'Show all 10 downloads' })).toBeTruthy()
  })

  it('sums up a list of two or more: saved, size, percent and time left', async () => {
    const downloads = [
      job({ id: 'd1', title: 'Saved one', state: 'done', percent: 100, size: 100_000_000, size_exact: true, file: 'C:\\a.mp4' }),
      job({ id: 'r1', title: 'Going one', state: 'downloading', percent: 50, speed: 2_000_000, size: 300_000_000 }),
      job({ id: 'w1', title: 'Waiting one', size: 100_000_000 }),
      job({ id: 'f1', title: 'Broken one', state: 'failed', size: 900_000_000, problem: { what: 'The site said no', todo: 'Try again later.', details: '', retry: true } }),
    ]
    serverAnswers(READY, { downloads })
    render(<App />)
    const total = await screen.findByRole('group', { name: 'All downloads' })
    // The failed one is left out; the rest come to 500 MB, half of it here.
    expect(within(total).getByText('1 of 3 saved')).toBeTruthy()
    expect(within(total).getByText('About 500 MB in all')).toBeTruthy()
    expect(within(total).getByText('50% · About 2 min left')).toBeTruthy()
    expect(within(total).getByRole('progressbar', { name: 'All downloads' }).getAttribute('aria-valuenow')).toBe('50')
    // Each download says its own size.
    expect(screen.getByText('Video · Best quality · MP4 · 150 MB of about 300 MB · 2 MB/s')).toBeTruthy()
    expect(screen.getByText('Video · Best quality · MP4 · about 100 MB')).toBeTruthy()
  })

  it('shows a playlist as one card that opens to show each of its downloads', async () => {
    const batch = { batch: 'b1', batch_title: 'Road Trips' }
    const downloads = [
      job({ id: 'd1', title: 'Coastline', state: 'done', percent: 100, size: 100_000_000, size_exact: true, file: 'C:\a.mp4', ...batch }),
      job({ id: 'r1', title: 'Desert', state: 'downloading', percent: 50, speed: 2_000_000, eta: 75, size: 300_000_000, ...batch }),
      job({ id: 'w1', title: 'Forest', size: 100_000_000, ...batch }),
      job({ id: 's1', title: 'On its own', size: 50_000_000 }),
    ]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    const card = await screen.findByRole('button', { name: /^Road Trips/ })
    expect(card.getAttribute('aria-expanded')).toBe('false')
    expect(within(card).getByText(/1 of 3 saved/)).toBeTruthy()
    expect(within(card).getByText(/About 500 MB in all/)).toBeTruthy()
    expect(within(card).getByText('50% · About 2 min left')).toBeTruthy()
    expect(within(card).getByRole('progressbar', { name: 'Road Trips' }).getAttribute('aria-valuenow')).toBe('50')
    // Shut, its downloads are not listed; the one on its own is, and so is the whole list's total.
    expect(screen.queryByRole('progressbar', { name: 'Desert' })).toBeNull()
    expect(screen.getByRole('progressbar', { name: 'On its own' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'All downloads' })).toBeTruthy()

    await user.click(card)
    expect(card.getAttribute('aria-expanded')).toBe('true')
    const inside = screen.getByRole('list', { name: 'The downloads of Road Trips' })
    expect(within(inside).getAllByRole('progressbar').map((bar) => bar.getAttribute('aria-label'))).toEqual(['Desert', 'Forest', 'Coastline'])
    expect(within(inside).getByText('50% · 1 min left')).toBeTruthy()
    expect(within(inside).getByText('Video · Best quality · MP4 · 150 MB of about 300 MB · 2 MB/s')).toBeTruthy()
    expect(within(inside).getByRole('button', { name: 'Pause: Desert' })).toBeTruthy()

    await user.click(card)
    expect(screen.queryByRole('list', { name: 'The downloads of Road Trips' })).toBeNull()
  })

  it('shows how far the sound has been converted, and how long is left', async () => {
    const batch = { batch: 'b1', batch_title: 'Critical Role: Campaign 4' }
    const converting = { state: 'finishing' as const, percent: 100, step: 'ExtractAudio', size: 215_000_000, size_exact: true }
    serverAnswers(READY, {
      downloads: [
        job({ id: 'c1', title: 'Knives and Thorns', ...converting, step_percent: 34.6, step_eta: 380, ...batch }),
        job({ id: 'c2', title: 'On the Scent', ...converting, step_percent: 20, step_eta: 540, ...batch }),
      ],
    })
    const user = userEvent.setup()
    render(<App />)
    const card = await screen.findByRole('button', { name: /^Critical Role: Campaign 4/ })
    // Everything is downloaded: the card says it is converting, and how long the slowest has left.
    expect(within(card).getByText('Converting · about 9 min left')).toBeTruthy()
    await user.click(card)
    expect(screen.getByText('Converting 34% · 6 min left')).toBeTruthy()
    expect(screen.getAllByText(/· 215 MB · Converting the sound$/)).toHaveLength(2)
    // The bar follows the converting, not the download that is done.
    expect(screen.getByRole('progressbar', { name: 'Knives and Thorns' }).getAttribute('aria-valuenow')).toBe('35')
  })

  it('says how many of a batch failed or are paused', async () => {
    const batch = { batch: 'b1', batch_title: '' }
    const broken = { what: 'The site said no', todo: 'Try again later.', details: '', retry: true }
    serverAnswers(READY, {
      downloads: [
        job({ id: 'd1', title: 'One', state: 'done', percent: 100, file: 'C:\a.mp4', ...batch }),
        job({ id: 'f1', title: 'Two', state: 'failed', problem: broken, ...batch }),
        job({ id: 'p1', title: 'Three', retry_at: 2_000_000_000, problem: broken, ...batch }),
      ],
    })
    render(<App />)
    const card = await screen.findByRole('button', { name: /^3 downloads/ })
    expect(within(card).getByText(/1 failed/)).toBeTruthy()
    expect(within(card).getByText(/1 paused/)).toBeTruthy()
    // One batch is the whole list, so there is no second total above it.
    expect(screen.queryByRole('group', { name: 'All downloads' })).toBeNull()
  })

  it('leaves the summary off for a single download', async () => {
    serverAnswers(READY, { downloads: [job({ id: 'w1', title: 'Waiting one', size: 100_000_000 })] })
    render(<App />)
    await screen.findByRole('progressbar', { name: 'Waiting one' })
    expect(screen.queryByRole('group', { name: 'All downloads' })).toBeNull()
  })

  it('shows the first 5 of a long list, then all of them on request', async () => {
    const downloads = [
      job({ id: 'r1', title: 'Running one', state: 'downloading', percent: 40 }),
      ...Array.from({ length: 13 }, (_, i) => job({ id: `w${i}`, title: `Waiting ${i + 1}` })),
    ]
    serverAnswers(READY, { downloads })
    const user = userEvent.setup()
    render(<App />)
    const more = await screen.findByRole('button', { name: 'Show all 14 downloads' })
    const list = () => within(document.querySelector('.download-list') as HTMLElement).getAllByRole('progressbar').map((bar) => bar.getAttribute('aria-label'))
    // The running one and the next to go come first.
    expect(list()).toEqual(['Running one', 'Waiting 1', 'Waiting 2', 'Waiting 3', 'Waiting 4'])
    await user.click(more)
    expect(list()).toHaveLength(14)
    await user.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(list()).toHaveLength(5)
  })
})

const SAVED: SavedFile[] = [
  {
    id: 1,
    path: 'C:\\Music\\Harbor Lights\\01 - Low Tide.mp3',
    name: '01 - Low Tide.mp3',
    folder: 'C:\\Music\\Harbor Lights',
    source: 'https://example.com/album',
    chapter: 0,
    title: 'Harbor Lights (Full Album)',
    what: 'Audio · MP3',
    format: 'MP3',
    saved_at: Date.UTC(2026, 11, 4) / 1000,
    there: false,
  },
  {
    id: 2,
    path: 'C:\\Films\\Big Buck Bunny.mp4',
    name: 'Big Buck Bunny.mp4',
    folder: 'C:\\Films',
    source: 'https://archive.org/details/bunny',
    chapter: null,
    title: 'Big Buck Bunny',
    what: 'Video · 720p · MP4',
    format: 'MP4',
    saved_at: Date.UTC(2026, 11, 1) / 1000,
    there: true,
  },
]

describe('saved files', () => {
  it('lists everything saved, filters it, shows a file and downloads one again', async () => {
    const savedAsked: URLSearchParams[] = []
    const savedShown: string[] = []
    const looked: string[] = []
    serverAnswers(READY, {
      saved: SAVED,
      savedAsked,
      savedShown,
      onLookup: (body) => {
        looked.push(body.url)
        return json(FOUND_VIDEO)
      },
    })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    // One panel at a time: Saved files takes the place of Settings.
    await user.click(screen.getByRole('button', { name: 'Saved files' }))
    expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull()
    const page = screen.getByRole('region', { name: 'Saved files' })
    expect(await within(page).findByText('2 files')).toBeTruthy()
    const names = () => within(page).queryAllByRole('listitem').map((li) => li.querySelector('.saved-name')?.textContent)
    expect(names()).toEqual(['01 - Low Tide.mp3', 'Big Buck Bunny.mp4'])
    expect(within(page).getByText('From: Harbor Lights (Full Album)')).toBeTruthy()
    expect(within(page).getByText('Not there any more: moved or deleted.')).toBeTruthy()

    await user.click(within(page).getByRole('button', { name: 'Video' }))
    await waitFor(() => expect(names()).toEqual(['Big Buck Bunny.mp4']))
    expect(savedAsked.at(-1)?.get('kind')).toBe('video')
    expect(within(page).getByText('1 of 2 files')).toBeTruthy()
    await user.click(within(page).getByRole('button', { name: 'Video and audio' }))
    await user.type(within(page).getByRole('searchbox', { name: 'Search saved files' }), 'nothing like it')
    expect(await within(page).findByText('0 of 2 files')).toBeTruthy()
    await user.click(within(page).getByRole('button', { name: 'Show them all' }))
    await waitFor(() => expect(names()).toHaveLength(2))

    await user.click(within(page).getByRole('button', { name: 'Show in folder: Big Buck Bunny.mp4' }))
    await waitFor(() => expect(savedShown).toEqual(['C:\\Films\\Big Buck Bunny.mp4']))
    await user.click(within(page).getByRole('button', { name: 'Open: Big Buck Bunny.mp4' }))
    await waitFor(() => expect(savedShown.at(-1)).toBe('open 2'))
    // A file that has gone cannot be opened.
    expect(within(page).queryByRole('button', { name: 'Open: 01 - Low Tide.mp3' })).toBeNull()

    await user.click(within(page).getByRole('button', { name: 'Download again: Big Buck Bunny.mp4' }))
    expect(await screen.findByText('Found a video')).toBeTruthy()
    expect(looked).toEqual(['https://archive.org/details/bunny'])
    expect((screen.getByRole('textbox', { name: 'Video or playlist link' }) as HTMLInputElement).value).toBe(
      'https://archive.org/details/bunny',
    )
    expect(screen.queryByRole('region', { name: 'Saved files' })).toBeNull()
  })

  it('says when nothing is saved yet, and leaves Show in folder out on a phone', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    const first = render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Saved files' }))
    expect(await screen.findByText('Nothing saved yet. Every file FrostByte saves shows here.')).toBeTruthy()
    expect(screen.queryByRole('searchbox')).toBeNull()
    first.unmount()

    serverAnswers({ ...READY, here: false }, { saved: SAVED })
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Saved files' }))
    expect(await screen.findByText('2 files')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Download again: Big Buck Bunny.mp4' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Show in folder/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Open: Big Buck Bunny.mp4' }).getAttribute('href')).toBe('/api/saved/2/file')
  })
})

describe('a link shared from a phone', () => {
  it('looks up the link in the address, then clears the address', async () => {
    const looked: string[] = []
    serverAnswers(READY, {
      onLookup: ({ url }) => {
        looked.push(url)
        return json(FOUND_VIDEO)
      },
    })
    window.history.pushState({}, '', '/?url=https://www.youtube.com/watch?v=abc&list=xyz')
    const user = userEvent.setup()
    render(<App />)
    // A video shared from a playlist asks which is meant, as a typed one does.
    await user.click(await screen.findByRole('button', { name: /^Just this video/ }))
    expect(await screen.findByText('Found a video')).toBeTruthy()
    expect(looked).toEqual(['https://www.youtube.com/watch?v=abc'])
    expect((screen.getByRole('textbox', { name: 'Video or playlist link' }) as HTMLInputElement).value).toBe(
      'https://www.youtube.com/watch?v=abc',
    )
    expect(window.location.search).toBe('')
  })
})

describe('what is remembered', () => {
  it('reopens with the setup and theme it was left with, with no presets to pick', async () => {
    const memory = freshMemory()
    memory.setup = { ...memory.setup, kind: 'audio', sound: 'flac', folders: [['artist']], file: ['title'] }
    memory.theme = 'mono'
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    await lookUpLink(FOUND_VIDEO.url)
    await screen.findByText('Found a video')
    expect(theme()).toBe('mono')
    expect(pressed(screen.getByRole('button', { name: /^Audio only/ }))).toBe(true)
    expect(pressed(screen.getByRole('button', { name: /^FLAC/ }))).toBe(true)
    expect(treeText()[1]).toBe('Harbor Light Workshop')
    expect(screen.queryByRole('button', { name: /^Preset/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save as a preset' })).toBeNull()
  })

  it('keeps every change on the computer for next time', async () => {
    const memory = freshMemory()
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink(FOUND_VIDEO.url)
    await screen.findByText('Found a video')
    await user.click(screen.getByRole('button', { name: /^MKV/ }))
    await user.click(screen.getByRole('switch', { name: 'Details inside the file (metadata)' }))
    await waitFor(() => expect(memory.setup.container).toBe('mkv'))
    await waitFor(() => expect(memory.setup.extras.details).toBe(false))
  })

  it('keeps Settings to what can be changed: no preset manager and no lists of what is remembered', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('textbox', { name: 'Video or playlist link' })
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('heading', { name: 'Save locations' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Presets' })).toBeNull()
    expect(screen.queryByText('Starts fresh each time')).toBeNull()
  })
})

describe('save locations', () => {
  it('adds a place, saves into it, and removes it', async () => {
    const memory = freshMemory()
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      memory,
      onLookup: () => json(FOUND_VIDEO),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [] }, 202)
      },
    })
    const user = await lookUpLink(FOUND_VIDEO.url)
    await screen.findByText('Found a video')
    // Save locations are the first part of Settings; the header has no other way in.
    expect(screen.queryByRole('button', { name: /^Saving to/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByRole('group', { name: 'Save locations' })).toBeTruthy()
    expect(pressed(screen.getByRole('button', { name: /^Downloads/ }))).toBe(true)
    expect((screen.getByRole('button', { name: 'Remove Downloads from the list' }) as HTMLButtonElement).disabled).toBe(true)

    // The form is folded away until it is wanted.
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /Add a save location/ }))
    const name = screen.getByRole('textbox', { name: 'Name' })
    expect(document.activeElement).toBe(name)
    const path = screen.getByRole('textbox', { name: 'Folder path' })
    await user.click(screen.getByRole('button', { name: 'Add to list' }))
    expect(screen.getByRole('alert').textContent).toBe('Type both a name and a folder path.')
    await user.type(name, 'Films')
    await user.type(path, 'Media\\Films')
    await user.click(screen.getByRole('button', { name: 'Add to list' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That is not a full folder path. It should look like D:\\Media\\Movies')

    await user.clear(path)
    await user.type(path, 'D:\\Media\\Films')
    await user.click(screen.getByRole('button', { name: 'Add to list' }))
    const films = await screen.findByRole('button', { name: /^Films/ })
    expect(pressed(films)).toBe(true)
    // Adding folds the form away again.
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull()
    expect(summaryValue('First file')).toBe('D:\\Media\\Films\\Restoring a 1968 Wooden Sailboat.mp4')

    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    await waitFor(() => expect(plans).toHaveLength(1))
    expect(plans[0].place).toBe('place1')

    await user.click(screen.getByRole('button', { name: 'Remove Films from the list' }))
    await waitFor(() => expect(pressed(screen.getByRole('button', { name: /^Downloads/ }))).toBe(true))
    expect(screen.queryByRole('button', { name: /^Films/ })).toBeNull()
    expect(screen.getByText('Films is off the list. The folder and its files stay where they are.')).toBeTruthy()
    expect(memory.places.map((p) => p.name)).toEqual(['Downloads'])
  })

  it('browses the computer for a folder, and fills in the path and name', async () => {
    const shortcuts = [
      { name: 'Home', path: 'C:\\Users\\me' },
      { name: 'C:', path: 'C:\\' },
    ]
    const home: FolderListing = {
      path: 'C:\\Users\\me',
      name: 'me',
      parent: 'C:\\Users',
      folders: [
        { name: 'Music', path: 'C:\\Users\\me\\Music' },
        { name: 'Videos', path: 'C:\\Users\\me\\Videos' },
      ],
      more: 0,
      shortcuts,
    }
    const music: FolderListing = {
      path: 'C:\\Users\\me\\Music',
      name: 'Music',
      parent: 'C:\\Users\\me',
      folders: [],
      more: 0,
      shortcuts,
    }
    serverAnswers(READY, { folders: { '': home, 'C:\\Users\\me\\Music': music } })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('button', { name: /Add a save location/ }))
    await user.click(screen.getByRole('button', { name: 'Browse…' }))

    const inHome = await screen.findByRole('list', { name: 'Folders in me' })
    expect(within(inHome).getAllByRole('button').map((b) => b.textContent)).toEqual(['Music', 'Videos'])
    expect(pressed(screen.getByRole('button', { name: 'Home' }))).toBe(true)
    await user.click(within(inHome).getByRole('button', { name: 'Music' }))
    expect(await screen.findByText('No folders in here.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Use this folder' }))
    expect((screen.getByRole('textbox', { name: 'Folder path' }) as HTMLInputElement).value).toBe('C:\\Users\\me\\Music')
    expect((screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Music')
    expect(screen.queryByRole('group', { name: 'Choose a folder' })).toBeNull()
  })

  it('leaves the folder browser out on a phone', async () => {
    serverAnswers({ ...READY, here: false })
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    await user.click(screen.getByRole('button', { name: /Add a save location/ }))
    expect(screen.getByRole('textbox', { name: 'Folder path' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Browse…' })).toBeNull()
  })
})

describe('phones and tablets', () => {
  it('lets phones in from Settings and shows the address and QR code', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const allow = await screen.findByRole('switch', { name: 'Allow phones on my network' })
    expect(allow.getAttribute('aria-checked')).toBe('false')
    expect(screen.queryByText('http://192.168.1.20:8787')).toBeNull()

    await user.click(allow)
    await waitFor(() => expect(allow.getAttribute('aria-checked')).toBe('true'))
    expect(screen.getByText('http://192.168.1.20:8787')).toBeTruthy()
    const qr = screen.getByRole('img', { name: 'QR code for http://192.168.1.20:8787' }) as HTMLImageElement
    expect(qr.getAttribute('src')).toBe('/api/network/qr?ip=192.168.1.20')
    expect(screen.getByText(/Never forward a port/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Tailscale' }))
    expect(screen.getByText('http://100.73.1.2:8787')).toBeTruthy()
  })

  it('says on the computer that only it can change these', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText(/^Only this computer can change these settings/)).toBeTruthy()
  })

  it('asks for the Windows permission before letting phones in', async () => {
    const fetchMock = serverAnswers(READY, { network: { state: { ...OFF_NETWORK }, firewall: { ...WINDOWS_FIREWALL }, outcome: 'declined' } })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const allow = await screen.findByRole('switch', { name: 'Allow phones on my network' })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/network/firewall', undefined))

    await user.click(allow)
    expect(screen.getByRole('group', { name: 'Windows needs your permission first' })).toBeTruthy()
    expect(allow.getAttribute('aria-checked')).toBe('false')

    // Saying No in the Windows window changes nothing and shows how to do it by hand.
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(/Windows was not given permission, so phones cannot get in yet/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Windows Firewall' })).toBeTruthy()
    expect(allow.getAttribute('aria-checked')).toBe('false')

    // Saying Yes lets phones in.
    fetchMock.mockClear()
    serverAnswers(READY, { network: { state: { ...OFF_NETWORK }, firewall: { ...WINDOWS_FIREWALL } } })
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(allow.getAttribute('aria-checked')).toBe('true'))
    expect(screen.queryByRole('group', { name: 'Windows needs your permission first' })).toBeNull()
    expect(screen.queryByText(/Windows is blocking phones/)).toBeNull()
  })

  it('finds what still keeps phones out on Windows and fixes it', async () => {
    const fetchMock = serverAnswers(READY, {
      network: {
        state: { ...OFF_NETWORK, allowed: true, listening: true },
        firewall: { ...WINDOWS_FIREWALL, blocked: true, network: { ...WINDOWS_FIREWALL.network!, public: true } },
      },
    })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText('Windows is blocking phones from reaching FrostByte')).toBeTruthy()
    expect(screen.getByText('Windows treats your cable (Ethernet) connection as public')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Fix it' }))
    await waitFor(() => expect(screen.queryByText('Windows is blocking phones from reaching FrostByte')).toBeNull())

    await user.click(screen.getByRole('button', { name: 'This is my home network' }))
    await waitFor(() => expect(screen.queryByText(/as public$/)).toBeNull())
    const asked = fetchMock.mock.calls.map(([path]) => path).filter((path) => String(path).startsWith('/api/network/firewall/'))
    expect(asked).toEqual(['/api/network/firewall/allow', '/api/network/firewall/home'])
  })

  it('opens the Windows network page when the Windows permission is not given', async () => {
    const fetchMock = serverAnswers(READY, {
      network: {
        state: { ...OFF_NETWORK, allowed: true, listening: true },
        firewall: { ...WINDOWS_FIREWALL, allowed: true, network: { name: 'Home', adapter: 'Wi-Fi', public: true, wireless: true } },
        outcome: 'declined',
      },
    })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(await screen.findByRole('button', { name: 'This is my home network' }))
    expect(await screen.findByText(/Windows was not given permission, so nothing changed/)).toBeTruthy()
    expect(screen.getByText('If you see a list, click "Home properties" first.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Open network settings' }))
    const open = fetchMock.mock.calls.find(([path]) => path === '/api/network/firewall/open')
    expect(JSON.parse(String(open?.[1]?.body))).toEqual({ page: 'network' })
  })

  it('sets, changes and removes the PIN', async () => {
    const fetchMock = serverAnswers(READY, { network: { state: { ...OFF_NETWORK, allowed: true, listening: true } } })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const field = await screen.findByLabelText(/Keep out other people/)
    await user.type(field, '12')
    await user.click(screen.getByRole('button', { name: 'Set PIN' }))
    expect(screen.getByRole('alert').textContent).toBe('Use 4 to 8 digits for the PIN.')

    await user.type(field, '34')
    await user.click(screen.getByRole('button', { name: 'Set PIN' }))
    expect(await screen.findByText('PIN saved. Phones will ask for it once.')).toBeTruthy()
    const put = fetchMock.mock.calls.find(([path, init]) => path === '/api/network' && init?.method === 'PUT' && String(init.body).includes('pin'))
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ pin: '1234' })

    await user.click(screen.getByRole('button', { name: 'Remove PIN' }))
    expect(await screen.findByText(/PIN removed/)).toBeTruthy()
    expect(screen.getByLabelText(/Keep out other people/)).toBeTruthy()
  })

  it('shows a phone the settings without letting it change them', async () => {
    serverAnswers(READY, { network: { state: { ...OFF_NETWORK, allowed: true, listening: true, pin_set: true, local: false } } })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const allow = await screen.findByRole('switch', { name: 'Allow phones on my network' })
    expect((allow as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('You can only change these settings on the computer FrostByte runs on (Office PC), not on a phone or tablet.')).toBeTruthy()
    expect(screen.getByText('Phones need a PIN to open FrostByte.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove PIN' })).toBeNull()
    expect(screen.getByText('Add FrostByte to your home screen')).toBeTruthy()
    expect(screen.getByText('Share links straight to FrostByte')).toBeTruthy()
    expect(screen.getByText(`${window.location.origin}/?url=`)).toBeTruthy()
  })

  it('runs as a server: any device may change the settings, with no desktop-only ones', async () => {
    serverAnswers(
      { ...READY, here: false, server: true },
      { network: { state: { ...OFF_NETWORK, allowed: true, listening: true, local: false, server: true } } },
    )
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText(/FrostByte runs as a server here, so every phone, tablet and computer/)).toBeTruthy()
    expect(screen.getByText('Set a PIN to keep other people on your network out.')).toBeTruthy()
    expect(screen.queryByRole('switch', { name: 'Allow phones on my network' })).toBeNull()
    expect(screen.getByText('Share links straight to FrostByte')).toBeTruthy()
    expect(((await screen.findByLabelText('Downloads at once')) as HTMLInputElement).disabled).toBe(false)
    await user.click(screen.getByRole('button', { name: /Add a save location/ }))
    expect(screen.getByRole('button', { name: 'Browse…' })).toBeTruthy()
    expect(screen.getByText(/A server has no screen of its own, so they go to Discord/)).toBeTruthy()
    expect(((await screen.findByLabelText('Webhook URL')) as HTMLInputElement).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: 'Allow notifications in this browser' })).toBeNull()
    for (const gone of ['Sign in through your browser', 'Port', 'Quit FrostByte']) {
      expect(screen.queryByText(gone)).toBeNull()
    }
    expect(screen.queryByRole('switch', { name: /^Start FrostByte with/ })).toBeNull()
    expect(screen.queryByText('Change this on the computer running FrostByte.')).toBeNull()
  })

  it('asks a phone for the PIN, then opens FrostByte', async () => {
    serverAnswers(READY, { network: { state: { ...OFF_NETWORK, allowed: true, pin_set: true, local: false }, pin: '4821' } })
    const user = userEvent.setup()
    render(<App />)
    const field = await screen.findByLabelText('PIN')
    await user.type(field, '0000')
    await user.click(screen.getByRole('button', { name: 'Open FrostByte' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That PIN is not right. Check it on the computer and try again.')

    await user.type(screen.getByLabelText('PIN'), '4821')
    await user.click(screen.getByRole('button', { name: 'Open FrostByte' }))
    expect(await screen.findByText('Paste a link. Pick what you want. Done.')).toBeTruthy()
    expect(screen.queryByText('Enter the PIN')).toBeNull()
  })
})

/** Pretend the screen is phone-sized. */
function onAPhone() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

describe('on a phone', () => {
  it('pins the first file to the bottom, with details in a sheet, and downloads from it', async () => {
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onDownload: (plan) => {
        plans.push(plan)
        return json({ added: [job({})] }, 202)
      },
    })
    onAPhone()
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')

    // The "Ready to go" card makes way for the bar.
    expect(screen.queryByRole('heading', { name: 'Ready to go' })).toBeNull()
    const bar = screen.getByRole('group', { name: 'Your first file' })
    expect(within(bar).getByText('1 file')).toBeTruthy()
    expect(within(bar).getByText('Downloads')).toBeTruthy()
    expect(within(bar).getByText('Restoring a 1968 Wooden Sailboat.mp4')).toBeTruthy()

    const details = screen.getByRole('button', { name: 'See details' })
    await user.click(details)
    expect(details.getAttribute('aria-expanded')).toBe('true')
    expect(details.textContent).toBe('Hide')
    const sheet = screen.getByRole('region', { name: 'Ready to go' })
    expect(within(sheet).getByText('Video · Best available (2160p) · MP4')).toBeTruthy()
    expect(within(sheet).getByRole('button', { name: 'Show the yt-dlp command' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Ready to go' })).toBeNull()

    // A name renamed in step 3 shows in the bar.
    await rename(user, 'Title', 'Restoring a 1968 Wooden Sailboat', 'Sailboat')
    expect(within(screen.getByRole('group', { name: 'Your first file' })).getByText('Sailboat.mp4')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(await screen.findByText('Added to the Downloads list.')).toBeTruthy()
    expect(plans).toHaveLength(1)
    expect(plans[0].items[0].name).toBe('Sailboat')
    expect((screen.getByRole('button', { name: 'Added' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('updating the helper tools', () => {
  it('says which newer tools are out and updates them from Settings', async () => {
    const outdated: Health = {
      ...READY,
      tools: {
        ytdlp: { ...READY.tools.ytdlp, latest: '2026.12.01', update_available: true },
        ffmpeg: { ...READY.tools.ffmpeg, update_available: true },
        deno: { ...READY.tools.deno, latest: '2.6.1', update_available: true },
      },
    }
    const fetchMock = serverAnswers(outdated)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText('A newer yt-dlp is out: 2026.12.01.')).toBeTruthy()
    expect(screen.getByText('A newer ffmpeg build is out.')).toBeTruthy()
    expect(screen.getByText('A newer deno is out: 2.6.1.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Update helper tools' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/tools/update', expect.objectContaining({ method: 'POST' }))
  })

  it('pause between downloads is off at first, and its length can be anything typed', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const pause = await screen.findByRole('switch', { name: 'Pause between downloads' })
    await waitFor(() => expect(pause.getAttribute('aria-checked')).toBe('false'))
    expect(screen.queryByLabelText('Seconds to wait')).toBeNull()

    await user.click(pause)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"pause_between":true}' }))
    const box = (await screen.findByLabelText('Seconds to wait')) as HTMLInputElement
    await waitFor(() => expect(box.value).toBe('3'))
    expect(screen.getByText(/^Recommended: 3 seconds\./)).toBeTruthy()

    await user.clear(box)
    await user.type(box, 'soon{Enter}')
    expect(within(box.closest('form')!).getByRole('alert').textContent).toBe('Type how many seconds to wait, such as 3 or 1.5.')
    await user.clear(box)
    await user.type(box, '1.5{Enter}')
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"pause_seconds":1.5}' }))
    expect(await screen.findByText('Saved. FrostByte waits 1.5 seconds between downloads.')).toBeTruthy()
  })

  it('a speed limit is typed in MB/s, 0 for none', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const box = (await screen.findByLabelText('Speed limit (MB/s)')) as HTMLInputElement
    await waitFor(() => expect(box.value).toBe('0'))
    const save = () => within(box.closest('form')!).getByRole('button', { name: 'Save' })

    await user.clear(box)
    await user.type(box, 'fast')
    await user.click(save())
    expect(within(box.closest('form')!).getByRole('alert').textContent).toBe('Type a speed in MB/s, such as 5 or 2.5, or 0 for no limit.')

    await user.clear(box)
    await user.type(box, '2.5{Enter}')
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"speed_limit":2.5}' }))
    expect(await screen.findByText('Saved. Downloads use at most 2.5 MB/s together.')).toBeTruthy()

    await user.clear(box)
    await user.type(box, '0{Enter}')
    expect(await screen.findByText('Saved. No speed limit.')).toBeTruthy()
  })

  it('finishes files in one step unless turned off', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const toggle = await screen.findByRole('switch', { name: 'Finish files in one step' })
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    expect(screen.getByText(/turn this off to let yt-dlp add them one at a time/)).toBeTruthy()
    await user.click(toggle)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"one_step_finish":false}' }))
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
  })

  it('keeps them up to date by itself unless turned off', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const toggle = await screen.findByRole('switch', { name: 'Keep helper tools up to date' })
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    await user.click(toggle)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"auto_update_tools":false}' }))
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
  })

  it('explains when it cannot update now', async () => {
    const fetchMock = serverAnswers(READY)
    const fallback = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) =>
      path === '/api/tools/update'
        ? json({ detail: 'Wait for the download to finish, then update the helper tools.' }, 409)
        : fallback(path, init),
    )
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(await screen.findByRole('button', { name: 'Update helper tools' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Wait for the download to finish, then update the helper tools.',
    )
  })
})

describe('notifications', () => {
  /** A stand-in for the browser's Notification, which jsdom does not have. */
  function fakeNotification(permission: NotificationPermission, answer: NotificationPermission = 'granted') {
    const shown: { title: string; body?: string }[] = []
    const Fake = vi.fn(function (this: unknown, title: string, options?: NotificationOptions) {
      shown.push({ title, body: options?.body })
    }) as unknown as typeof Notification & { permission: NotificationPermission }
    Object.assign(Fake, {
      permission,
      requestPermission: vi.fn(async () => {
        Fake.permission = answer
        return answer
      }),
    })
    vi.stubGlobal('Notification', Fake)
    return { Fake, shown }
  }

  it('starts FrostByte with Windows from Settings', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const toggle = await screen.findByRole('switch', { name: 'Start FrostByte with Windows' })
    await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false))
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await user.click(toggle)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"start_with_computer":true}' }))
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
  })

  it('says when starting with the computer cannot be changed, or starts another copy', async () => {
    const start = { available: false, on: false, elsewhere: null, system: 'mac' as const }
    serverAnswers(READY, { settings: { ...SETTINGS, start_with_computer: start } })
    const user = userEvent.setup()
    const first = render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const toggle = await screen.findByRole('switch', { name: 'Open FrostByte when you log in' })
    expect(await screen.findByText('Only the FrostByte app can do this. This copy runs from the source code.')).toBeTruthy()
    expect((toggle as HTMLButtonElement).disabled).toBe(true)
    first.unmount()

    const elsewhere = { available: true, on: true, elsewhere: 'D:\\Old\\FrostByte.exe', system: 'windows' as const }
    serverAnswers(READY, { settings: { ...SETTINGS, start_with_computer: elsewhere } })
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText('D:\\Old\\FrostByte.exe', { exact: false })).toBeTruthy()
    expect(await screen.findByText(/not this one\. Turn this off and on again to start this one instead\./)).toBeTruthy()
  })

  it('quits FrostByte from Settings on the computer, and not from a phone', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    const first = render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(await screen.findByRole('button', { name: 'Quit FrostByte' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/quit', { method: 'POST' })
    expect(await screen.findByText('FrostByte has stopped. Start it again to use it.')).toBeTruthy()
    first.unmount()

    serverAnswers({ ...READY, here: false })
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await screen.findByRole('heading', { name: 'Settings' })
    expect(screen.queryByRole('button', { name: 'Quit FrostByte' })).toBeNull()
  })

  it('downloads at once is typed in, any whole number, 0 for all at once', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const box = (await screen.findByLabelText('Downloads at once')) as HTMLInputElement
    await waitFor(() => expect(box.value).toBe('0')) // 0 at first: no limit
    expect(screen.getByText(/0 downloads everything on the list at the same time/)).toBeTruthy()
    const save = () => within(box.closest('form')!).getByRole('button', { name: 'Save' })
    expect((save() as HTMLButtonElement).disabled).toBe(true) // nothing changed yet

    // Anything but a whole number is turned away before it is sent.
    await user.clear(box)
    await user.type(box, '2.5')
    await user.click(save())
    expect(screen.getByRole('alert').textContent).toBe('Type a whole number, such as 3, or 0 to download everything at the same time.')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/settings', expect.objectContaining({ method: 'PUT' }))

    // No upper limit: it is the person's choice.
    await user.clear(box)
    await user.type(box, '12{Enter}')
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"downloads_at_once":12}' }))
    expect(await screen.findByText('Saved. Up to 12 downloads at the same time.')).toBeTruthy()

    await user.clear(box)
    await user.type(box, '0')
    await user.click(save())
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"downloads_at_once":0}' }))
    expect(await screen.findByText('Saved. Everything on the list downloads at the same time.')).toBeTruthy()
  })

  it('are on at first, and can be turned off', async () => {
    const fetchMock = serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const toggle = await screen.findByRole('switch', { name: 'Tell me when downloads finish' })
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'))
    await user.click(toggle)
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"notifications":false}' }))
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'))
  })

  it('asks this browser to allow them, when there is no icon next to the clock', async () => {
    const { Fake } = fakeNotification('default')
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(await screen.findByRole('button', { name: 'Allow notifications in this browser' }))
    expect(Fake.requestPermission).toHaveBeenCalled()
    expect(await screen.findByText('They show in this browser while FrostByte is open in it.')).toBeTruthy()
  })

  it('says when this browser blocks them', async () => {
    fakeNotification('denied')
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText(/This browser is blocking FrostByte’s notifications/)).toBeTruthy()
  })

  it('needs nothing from the browser when the icon next to the clock shows them', async () => {
    fakeNotification('default')
    serverAnswers(READY, { notifications: () => ({ system: true, latest: 0, events: [] }) })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await screen.findByRole('switch', { name: 'Tell me when downloads finish' })
    expect(screen.queryByRole('button', { name: 'Allow notifications in this browser' })).toBeNull()
  })

  it('posts them to a Discord webhook as well, tried before it is saved', async () => {
    const hook = 'https://discord.com/api/webhooks/123/secret-part-x9Qz'
    const fetchMock = serverAnswers(READY, {
      onSave: (body) => json({ ...SETTINGS, webhook: (body as { webhook?: string | null }).webhook ? 'discord.com …x9Qz' : null }),
    })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const box = (await screen.findByLabelText('Webhook URL')) as HTMLInputElement
    await waitFor(() => expect(box.disabled).toBe(false))
    const form = box.closest('form')!

    await user.type(box, 'discord.com/api/webhooks/123')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(within(form).getByRole('alert').textContent).toBe('Paste the whole webhook URL, starting with https://.')

    await user.clear(box)
    await user.type(box, hook)
    await user.click(within(form).getByRole('button', { name: 'Send a test' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/notifications/test', expect.objectContaining({ body: JSON.stringify({ webhook: hook }) }))
    expect(await within(form).findByText('Sent. Look for “FrostByte is connected” in the channel.')).toBeTruthy()

    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: JSON.stringify({ webhook: hook }) }))
    expect(await within(form).findByText('discord.com …x9Qz')).toBeTruthy()
    expect(screen.queryByLabelText('Webhook URL')).toBeNull()

    await user.click(within(form).getByRole('button', { name: 'Send a test' }))
    expect(fetchMock).toHaveBeenLastCalledWith('/api/notifications/test', expect.objectContaining({ body: '{}' }))

    await user.click(within(form).getByRole('button', { name: 'Remove' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/settings', expect.objectContaining({ body: '{"webhook":null}' }))
    expect(await within(form).findByText('Removed. Nothing is posted to Discord now.')).toBeTruthy()
    expect(screen.getByLabelText('Webhook URL')).toBeTruthy()
  })

  it('says why a test message did not arrive', async () => {
    serverAnswers(READY, {
      onTestWebhook: () => json({ detail: 'discord.com says there is no such webhook. It may have been deleted: copy its URL again.' }, 502),
    })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    const box = (await screen.findByLabelText('Webhook URL')) as HTMLInputElement
    await waitFor(() => expect(box.disabled).toBe(false))
    await user.type(box, 'https://discord.com/api/webhooks/1/gone')
    await user.click(within(box.closest('form')!).getByRole('button', { name: 'Send a test' }))
    expect((await within(box.closest('form')!).findByRole('alert')).textContent).toBe(
      'discord.com says there is no such webhook. It may have been deleted: copy its URL again.',
    )
  })

  it('shows new ones in this browser, but not ones sent before the page opened', async () => {
    const { shown } = fakeNotification('granted')
    let answer = { system: false, latest: 3, events: [{ id: 3, title: 'Download finished', message: 'Old is saved.' }] }
    const fetchMock = serverAnswers(READY, { notifications: () => answer })
    const asked = () => fetchMock.mock.calls.filter(([path]) => String(path).startsWith('/api/notifications')).length
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      render(<App />)
      await waitFor(() => expect(asked()).toBe(1))
      answer = { system: false, latest: 4, events: [{ id: 4, title: 'Download finished', message: 'New is saved.' }] }
      await vi.advanceTimersByTimeAsync(10_000)
      await waitFor(() => expect(shown).toEqual([{ title: 'Download finished', body: 'New is saved.' }]))
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('watching a channel or playlist', () => {
  const WATCH: Watch = {
    id: 'w1',
    url: 'https://www.youtube.com/playlist?list=xyz',
    title: 'Late Night Jazz Albums',
    channel: 'Harbor Light Workshop',
    thumbnail: null,
    every: { count: 6, unit: 'hours' },
    start: null,
    mode: 'download',
    paused: false,
    created: Date.now() / 1000 - 86400,
    last_checked: Date.now() / 1000 - 10 * 60,
    next_check: Date.now() / 1000 + 5 * 3600 + 100,
    checking: false,
    problem: null,
    waiting: [],
    last_new: null,
    filters: null,
    what: 'Video · 1080p · MP4',
    place: 'Downloads',
    choices: { kind: 'video', quality: '1080', container: 'mp4', sound: 'mp3', place: 'downloads' },
  }
  const fresh = (watches: Watch[] = []): FakeWatching => ({ watches: watches.map((w) => ({ ...w })), made: [], asked: [] })

  it('starts from Ready to go, with how often and what to do', async () => {
    const watching = fresh()
    serverAnswers(READY, { onLookup: () => json(FOUND_PLAYLIST), watching })
    const user = await lookUpLink('https://www.youtube.com/playlist?list=xyz')
    const toggle = await screen.findByRole('switch', { name: 'Keep watching for new videos' })
    expect(screen.queryByRole('button', { name: 'Start watching' })).toBeNull()
    await user.click(toggle)

    const count = screen.getByRole('textbox', { name: 'Check every' })
    await user.clear(count)
    await user.type(count, '10')
    await user.selectOptions(screen.getByRole('combobox', { name: /^Minutes, hours/ }), 'minutes')
    expect(screen.getByRole('alert').textContent).toContain('Every 15 minutes at the most often')
    expect((screen.getByRole('button', { name: 'Start watching' }) as HTMLButtonElement).disabled).toBe(true)

    await user.clear(count)
    await user.type(count, '6')
    await user.selectOptions(screen.getByRole('combobox', { name: /^Minutes, hours/ }), 'hours')
    await user.click(screen.getByRole('button', { name: 'Only tell me' }))
    expect(screen.getByText('They wait on the Watching page until you download them.')).toBeTruthy()
    await user.click(screen.getByRole('switch', { name: 'Only some new videos' }))
    await user.type(screen.getByRole('textbox', { name: 'Longer than' }), '20')
    await user.click(screen.getByRole('button', { name: 'Start watching' }))

    expect(await screen.findByText('Watching. FrostByte checks every 6 hours.')).toBeTruthy()
    expect(watching.made).toHaveLength(1)
    const made = watching.made[0]
    expect(made.url).toBe('https://www.youtube.com/playlist?list=xyz')
    expect(made.every).toEqual({ count: 6, unit: 'hours' })
    expect(made.mode).toBe('tell')
    expect(made.filters).toEqual({ words: [], longer_than: 20 })
    // Everything listed now is seen, picked or not.
    expect(made.known).toEqual(['a', 'b', 'c'])
    expect(made.setup.kind).toBe('video')
    expect(made.setup.layout.file).toEqual(['title'])

    await user.click(screen.getByRole('button', { name: 'See what is watched' }))
    expect(await screen.findByRole('heading', { name: 'Watching' })).toBeTruthy()
  })

  it('is not offered for a single video', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByRole('heading', { name: 'Ready to go' })
    expect(screen.queryByRole('switch', { name: 'Keep watching for new videos' })).toBeNull()
  })

  it('lists what is watched, with Check now, Pause, Edit and Delete', async () => {
    const watching = fresh([WATCH])
    serverAnswers(READY, { watching })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Watching' }))
    const item = await screen.findByRole('listitem', { name: 'Late Night Jazz Albums' })
    expect(within(item).getByText('Checks every 6 hours · Downloads new videos')).toBeTruthy()
    expect(within(item).getByText('Video · 1080p · MP4 · Saving to Downloads')).toBeTruthy()
    expect(within(item).getByText('Last checked 10 minutes ago · Next check in 5 hours')).toBeTruthy()

    await user.click(within(item).getByRole('button', { name: 'Check now' }))
    expect(await within(item).findByText(/Checking now…/)).toBeTruthy()
    await user.click(within(item).getByRole('button', { name: 'Pause' }))
    expect(watching.asked).toContainEqual({ path: '/api/watches/w1', method: 'PUT', body: { paused: true } })
    expect(await within(item).findByRole('button', { name: 'Resume' })).toBeTruthy()

    await user.click(within(item).getByRole('button', { name: 'Edit' }))
    const count = within(item).getByRole('textbox', { name: 'Check every' })
    await user.clear(count)
    await user.type(count, '2')
    await user.selectOptions(within(item).getByRole('combobox', { name: /^Minutes, hours/ }), 'days')
    await user.click(within(item).getByRole('button', { name: 'Save' }))
    expect(watching.asked).toContainEqual({
      path: '/api/watches/w1',
      method: 'PUT',
      body: {
        title: 'Late Night Jazz Albums',
        every: { count: 2, unit: 'days' },
        mode: 'download',
        kind: 'video',
        quality: '1080',
        container: 'mp4',
        sound: 'mp3',
        place: 'downloads',
        filters: { words: [], longer_than: null },
      },
    })
    expect(await within(item).findByText('Checks every 2 days · Downloads new videos')).toBeTruthy()

    // Paused, Delete does not suggest pausing.
    await user.click(within(item).getByRole('button', { name: 'Delete' }))
    const confirm = within(item).getByRole('group', { name: 'Delete Late Night Jazz Albums?' })
    expect(confirm.textContent).not.toContain('press Pause instead')
    await user.click(within(confirm).getByRole('button', { name: 'Keep it' }))
    await user.click(within(item).getByRole('button', { name: 'Resume' }))
    await user.click(await within(item).findByRole('button', { name: 'Delete' }))
    const again = within(item).getByRole('group', { name: 'Delete Late Night Jazz Albums?' })
    expect(again.textContent).toContain('To stop checking for a while and keep it here, press Pause instead.')
    await user.click(within(again).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/Nothing is watched yet/)).toBeTruthy()
  })

  it('edits the name, what new videos are saved as, and where', async () => {
    const watching = fresh([{ ...WATCH, place: null, choices: { ...WATCH.choices, place: null } }])
    const memory = freshMemory()
    memory.places.push({ id: 'music', name: 'Music', path: 'E:\\Music' })
    serverAnswers(READY, { watching, memory })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Watching' }))
    const item = await screen.findByRole('listitem', { name: 'Late Night Jazz Albums' })
    expect(within(item).getByText(/Press Edit to pick another one/)).toBeTruthy()
    await user.click(within(item).getByRole('button', { name: 'Edit' }))
    const form = within(item).getByRole('form', { name: 'Edit Late Night Jazz Albums' })

    const name = within(form).getByRole('textbox', { name: 'Name' })
    await user.clear(name)
    expect(within(form).getByRole('alert').textContent).toBe('Type a name for it.')
    await user.type(name, 'Jazz')
    // The save location was removed, so one has to be picked.
    const save = within(form).getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Save to' }), 'music')

    await user.click(within(form).getByRole('button', { name: 'Audio only' }))
    expect(within(form).queryByRole('group', { name: 'Picture quality' })).toBeNull()
    await user.click(within(form).getByRole('button', { name: 'FLAC' }))
    await user.click(within(form).getByRole('button', { name: 'Only tell me' }))
    await user.click(save)

    expect(watching.asked).toContainEqual({
      path: '/api/watches/w1',
      method: 'PUT',
      body: {
        title: 'Jazz',
        every: { count: 6, unit: 'hours' },
        mode: 'tell',
        kind: 'audio',
        quality: '1080',
        container: 'mp4',
        sound: 'flac',
        place: 'music',
        filters: { words: [], longer_than: null },
      },
    })
    expect(await screen.findByRole('listitem', { name: 'Jazz' })).toBeTruthy()
  })

  it('keeps only some new videos: titles with some words, longer than some minutes', async () => {
    const watching = { ...fresh(), preview: () => MARKIPLIER }
    const { user } = await openAdd(watching)
    await user.type(screen.getByRole('textbox', { name: 'Channel or playlist link' }), 'youtube.com/@markiplier')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    const form = await screen.findByRole('form', { name: 'Add a watch' })
    const start = within(form).getByRole('button', { name: 'Start watching' }) as HTMLButtonElement

    await user.click(within(form).getByRole('switch', { name: 'Only some new videos' }))
    // Nothing typed yet: no red, but it waits.
    expect(within(form).queryByRole('alert')).toBeNull()
    expect(within(form).getByText('Type some words or a length, or switch "Only some new videos" off.')).toBeTruthy()
    expect(start.disabled).toBe(true)

    const minutes = within(form).getByRole('textbox', { name: 'Longer than' })
    await user.type(minutes, '1.5')
    expect(within(form).getByRole('alert').textContent).toBe('Type the minutes as a whole number, such as 10.')
    expect(start.disabled).toBe(true)
    await user.clear(minutes)
    await user.type(minutes, '10')
    await user.type(within(form).getByRole('textbox', { name: 'With any of these in the title' }), 'Scary, part 2,, scary ')
    expect(start.disabled).toBe(false)
    await user.click(start)

    const item = await screen.findByRole('listitem', { name: 'Markiplier' })
    expect(watching.linked?.[0].filters).toEqual({ words: ['Scary', 'part 2'], longer_than: 10 })
    expect(within(item).getByText('Only titles with “Scary” or “part 2”, longer than 10 minutes')).toBeTruthy()
  })

  it('shows, changes and takes away the filters in Edit', async () => {
    const lastNew = { count: 3, at: Date.now() / 1000 - 2 * 3600, left_out: 1 }
    const watching = fresh([{ ...WATCH, filters: { words: [], longer_than: 5 }, last_new: lastNew }])
    serverAnswers(READY, { watching })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Watching' }))
    const item = await screen.findByRole('listitem', { name: 'Late Night Jazz Albums' })
    expect(within(item).getByText('Only videos longer than 5 minutes')).toBeTruthy()
    expect(within(item).getByText(/Found 3 new 2 hours ago, 1 left out by the filters/)).toBeTruthy()

    await user.click(within(item).getByRole('button', { name: 'Edit' }))
    let form = within(item).getByRole('form', { name: 'Edit Late Night Jazz Albums' })
    expect(within(form).getByRole('switch', { name: 'Only some new videos' }).getAttribute('aria-checked')).toBe('true')
    expect((within(form).getByRole('textbox', { name: 'Longer than' }) as HTMLInputElement).value).toBe('5')
    await user.type(within(form).getByRole('textbox', { name: 'With any of these in the title' }), 'live')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    expect(await within(item).findByText('Only titles with “live”, longer than 5 minutes')).toBeTruthy()

    await user.click(within(item).getByRole('button', { name: 'Edit' }))
    form = within(item).getByRole('form', { name: 'Edit Late Night Jazz Albums' })
    await user.click(within(form).getByRole('switch', { name: 'Only some new videos' }))
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(within(item).queryByText(/^Only (titles|videos)/)).toBeNull())
    expect(watching.asked.at(-1)?.body).toMatchObject({ filters: { words: [], longer_than: null } })
  })

  const MARKIPLIER: WatchPreview = {
    url: 'https://youtube.com/@markiplier/videos',
    title: 'Markiplier - Videos',
    channel: 'Markiplier',
    thumbnail: null,
    newest_first: true,
    latest: { title: '3 SCARY GAMES #118', url: 'https://www.youtube.com/watch?v=BdKOLRl1RZ0' },
    same: [],
  }

  async function openAdd(watching: FakeWatching, memory = freshMemory()) {
    const fetchMock = serverAnswers(READY, { watching, memory })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Watching' }))
    await user.click(await screen.findByRole('button', { name: 'Add a channel or playlist' }))
    return { user, fetchMock }
  }

  it('adds a channel from its link, for what is posted from now on, without looking up the rest', async () => {
    const watching = { ...fresh(), preview: () => MARKIPLIER }
    const memory = freshMemory()
    memory.places.push({ id: 'music', name: 'Music', path: 'E:\\Music' })
    const { user, fetchMock } = await openAdd(watching, memory)

    const box = screen.getByRole('textbox', { name: 'Channel or playlist link' })
    await user.type(box, 'not a link')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('alert').textContent).toContain('That does not look like a link')
    await user.clear(box)
    await user.type(box, 'youtube.com/@markiplier')
    await user.click(screen.getByRole('button', { name: 'Next' }))

    const form = await screen.findByRole('form', { name: 'Add a watch' })
    expect(within(form).getByText('Newest video now: 3 SCARY GAMES #118. Only videos posted after it are new.')).toBeTruthy()
    // The channel's name rather than its tab's.
    expect((within(form).getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Markiplier')
    expect(within(form).getByText('New videos are saved in a folder with this name.')).toBeTruthy()

    const count = within(form).getByRole('textbox', { name: 'Check every' })
    await user.clear(count)
    await user.type(count, '6')
    await user.selectOptions(within(form).getByRole('combobox', { name: /^Minutes, hours/ }), 'hours')
    await user.click(within(form).getByRole('switch', { name: 'At a set time' }))
    fireEvent.change(within(form).getByLabelText('Check at'), { target: { value: '18:30' } })
    expect(within(form).getByText(/^First at 6:30\sPM, then every 6 hours from 6:30\sPM\.$/)).toBeTruthy()
    await user.click(within(form).getByRole('button', { name: 'Only tell me' }))
    await user.click(within(form).getByRole('button', { name: 'Audio only' }))
    await user.click(within(form).getByRole('button', { name: 'FLAC' }))
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Save to' }), 'music')
    await user.click(within(form).getByRole('button', { name: 'Start watching' }))

    expect(await screen.findByText('Watching Markiplier. Only videos posted from now on are new.')).toBeTruthy()
    const item = screen.getByRole('listitem', { name: 'Markiplier' })
    expect(within(item).getByText(/^Checks every 6 hours from 6:30\sPM · Only tells you$/)).toBeTruthy()
    const [made] = watching.linked ?? []
    expect(made).toMatchObject({
      url: 'https://youtube.com/@markiplier/videos',
      title: 'Markiplier',
      every: { count: 6, unit: 'hours' },
      mode: 'tell',
      kind: 'audio',
      sound: 'flac',
      place: 'music',
      again: false,
    })
    const start = new Date((made.start ?? 0) * 1000)
    expect([start.getHours(), start.getMinutes()]).toEqual([18, 30])
    expect(start.getTime()).toBeGreaterThan(Date.now())
    // Nothing went through the download steps.
    expect(fetchMock.mock.calls.some(([path]) => path === '/api/lookup')).toBe(false)
    expect(screen.queryByRole('heading', { name: 'Ready to go' })).toBeNull()
  })

  it('says when the link is already watched, and goes on only if asked to', async () => {
    const watching = { ...fresh([WATCH]), preview: () => ({ ...MARKIPLIER, same: [WATCH] }) }
    const { user } = await openAdd(watching)

    async function next() {
      await user.type(screen.getByRole('textbox', { name: 'Channel or playlist link' }), 'youtube.com/@markiplier')
      await user.click(screen.getByRole('button', { name: 'Next' }))
      return screen.findByRole('group', { name: 'Already watched' })
    }

    let already = await next()
    expect(already.textContent).toContain('FrostByte already watches this.')
    expect(already.textContent).toContain('Checks every 6 hours · Video · 1080p · MP4 · Saving to Downloads')
    await user.click(within(already).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('group', { name: 'Already watched' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Add a channel or playlist' }))

    already = await next()
    await user.click(within(already).getByRole('button', { name: 'Continue' }))
    await user.click(await screen.findByRole('button', { name: 'Start watching' }))
    await screen.findByText('Watching Markiplier. Only videos posted from now on are new.')
    expect(watching.linked?.map((w) => [w.again, w.start])).toEqual([[true, null]])
  })

  it('says when the link is one video, and a playlist counts what is in it as seen', async () => {
    const watching = fresh()
    const { user } = await openAdd(watching)
    const box = screen.getByRole('textbox', { name: 'Channel or playlist link' })
    await user.type(box, 'https://www.youtube.com/watch?v=abc')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect((await screen.findByRole('alert')).textContent).toContain('This link is one video')

    watching.preview = () => ({ ...MARKIPLIER, url: 'https://www.youtube.com/playlist?list=xyz', title: 'Jazz', newest_first: false, latest: null })
    await user.clear(box)
    await user.type(box, 'https://www.youtube.com/playlist?list=xyz')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    const form = await screen.findByRole('form', { name: 'Add a watch' })
    expect(within(form).getByText('Everything in it now counts as seen. Only videos added from now on are new.')).toBeTruthy()
    expect((within(form).getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Jazz')
  })

  it('changes or takes away the set time in Edit', async () => {
    const six = new Date()
    six.setHours(18, 0, 0, 0)
    const watching = fresh([{ ...WATCH, every: { count: 1, unit: 'days' }, start: six.getTime() / 1000 }])
    serverAnswers(READY, { watching })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Watching' }))
    const item = await screen.findByRole('listitem', { name: 'Late Night Jazz Albums' })
    expect(within(item).getByText(/^Checks every day at 6:00\sPM · Downloads new videos$/)).toBeTruthy()

    await user.click(within(item).getByRole('button', { name: 'Edit' }))
    expect((within(item).getByLabelText('Check at') as HTMLInputElement).value).toBe('18:00')
    await user.click(within(item).getByRole('button', { name: 'Save' }))
    // Unchanged, so the time it keeps to is left alone.
    expect(watching.asked.at(-1)?.body).not.toHaveProperty('start')

    await user.click(await within(item).findByRole('button', { name: 'Edit' }))
    await user.click(within(item).getByRole('switch', { name: 'At a set time' }))
    await user.click(within(item).getByRole('button', { name: 'Save' }))
    expect(watching.asked.at(-1)?.body).toMatchObject({ start: 0 })
  })

  it('watches a channel through its Videos tab when started from Ready to go', async () => {
    const watching = fresh()
    const asked: string[] = []
    const tabs = {
      ...FOUND_PLAYLIST,
      url: 'https://www.youtube.com/@harbor',
      title: 'Harbor',
      entries: FOUND_PLAYLIST.entries.slice(0, 2).map((e, i) => ({ ...e, url: `https://www.youtube.com/@harbor/${['videos', 'shorts'][i]}` })),
    }
    const videos = { ...FOUND_PLAYLIST, url: 'https://www.youtube.com/@harbor/videos', title: 'Harbor - Videos' }
    serverAnswers(READY, {
      onLookup: ({ url }) => {
        asked.push(url)
        return json(url.endsWith('/videos') ? videos : tabs)
      },
      watching,
    })
    const user = await lookUpLink('https://www.youtube.com/@harbor')
    await user.click(await screen.findByRole('switch', { name: 'Keep watching for new videos' }))
    expect(screen.getByText(/FrostByte watches its Videos tab for new videos/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Start watching' }))
    expect(await screen.findByText('Watching. FrostByte checks every day.')).toBeTruthy()
    expect(asked).toEqual(['https://www.youtube.com/@harbor', 'https://www.youtube.com/@harbor/videos'])
    expect(watching.made[0].url).toBe('https://www.youtube.com/@harbor/videos')
    expect(watching.made[0].known).toEqual(['a', 'b', 'c'])
  })

  it('asks in Ready to go before watching the same link a second time', async () => {
    const watching = fresh([WATCH])
    serverAnswers(READY, { onLookup: () => json(FOUND_PLAYLIST), watching })
    const user = await lookUpLink(WATCH.url)
    await user.click(await screen.findByRole('switch', { name: 'Keep watching for new videos' }))
    await user.click(screen.getByRole('button', { name: 'Start watching' }))
    const already = await screen.findByRole('group', { name: 'Already watched' })
    expect(watching.made).toHaveLength(0)
    await user.click(within(already).getByRole('button', { name: 'Watch it again' }))
    expect(await screen.findByText('Watching. FrostByte checks every day.')).toBeTruthy()
    expect(watching.made.map((m) => m.again)).toEqual([true])
  })

  it('downloads new videos that wait', async () => {
    const watching = fresh([{ ...WATCH, mode: 'tell', waiting: [{ url: 'd', title: 'Blue Hour' }, { url: 'e', title: 'Last Call' }] }])
    serverAnswers(READY, { watching })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Watching' }))
    const item = await screen.findByRole('listitem', { name: 'Late Night Jazz Albums' })
    expect(within(item).getByText('2 new videos waiting')).toBeTruthy()
    expect(within(item).getByText('Blue Hour')).toBeTruthy()
    await user.click(within(item).getByRole('button', { name: 'Download them' }))
    expect(watching.asked).toContainEqual({ path: '/api/watches/w1/download', method: 'POST', body: {} })
    expect(await within(item).findByText(/Added to the Downloads list/)).toBeTruthy()
  })
})

describe('room on the drive', () => {
  const room = (free: number) => ({
    drive: 'C:',
    free,
    low: free < 500 * 1024 * 1024,
    low_bytes: 500 * 1024 * 1024,
  })

  it('says kindly when the files will not fit', async () => {
    const asked: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () => json(FOUND_VIDEO),
      onCheck: (plan) => {
        asked.push(plan)
        return json({ files: [], room: room(300e6) })
      },
    })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    const warning = await screen.findByRole('group', { name: 'There isn’t enough room on C:' })
    expect(warning.textContent).toMatch(/This download needs about [\d.]+ (MB|GB), and C: has 300 MB free\./)
    expect(warning.textContent).not.toContain('Recycle Bin')
    expect(warning.textContent).toContain('pauses when the drive is full and carries on once there is room')
    // Sizes are estimates, so downloading is still allowed.
    expect((screen.getByRole('button', { name: /^Download/ }) as HTMLButtonElement).disabled).toBe(false)
    const before = asked.length
    await user.click(within(warning).getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(asked.length).toBeGreaterThan(before))
  })

  it('says nothing when there is plenty of room', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO), onCheck: () => json({ files: [], room: room(500e9) }) })
    await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByRole('heading', { name: 'Ready to go' })
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(screen.queryByText(/enough room|almost full/)).toBeNull()
  })
})
