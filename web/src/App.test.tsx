import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import type { DownloadPlan, Found, Health, Job, NetworkState, Settings } from './api.ts'
import { STARTERS, freshMemory, memoryAnswer, type FakeMemory } from './test-memory.ts'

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
  app: { name: 'FrostByte', version: '0.1.0' },
  ready: true,
  fetching: false,
  tools: {
    ytdlp: tool('ytdlp', 'yt-dlp', { version: '2026.11.23' }),
    ffmpeg: tool('ffmpeg', 'ffmpeg', { version: '7.1.1' }),
  },
  saving_to: { computer: 'Office PC', name: 'Downloads', folder: 'C:\\Users\\me\\Downloads' },
}

const NOTHING_INSTALLED: Health = {
  ...READY,
  ready: false,
  tools: {
    ytdlp: tool('ytdlp', 'yt-dlp', { state: 'missing', version: null, path: null, source: null }),
    ffmpeg: tool('ffmpeg', 'ffmpeg', { state: 'missing', version: null, path: null, source: null }),
  },
}

const SETTINGS: Settings = {
  port: 8787,
  theme: 'color',
  running_port: 8787,
  default_port: 8787,
  min_port: 1024,
  max_port: 65535,
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

interface ServerOptions {
  /** What the server remembers. A fresh first start when left out. */
  memory?: FakeMemory
  settings?: Settings
  onSave?: (body: { port: number }) => Response
  onLookup?: (body: { url: string }) => Response
  /** The Downloads list the server holds. Tests may change it between requests. */
  downloads?: Job[]
  onDownload?: (plan: DownloadPlan) => Response
  onCommand?: (plan: DownloadPlan) => Response
  onDetails?: (body: { url: string }) => Response
  /** Phones on the network. Left out, this is the computer itself with phones not allowed. */
  network?: FakeNetwork
}

interface FakeNetwork {
  state: NetworkState
  /** The PIN this device must give, or null when it is in. */
  pin?: string | null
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
  const settings = options.settings ?? SETTINGS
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
        const change = JSON.parse(String(init.body)) as { port?: number; theme?: 'color' | 'mono' }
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
    if (path === '/api/downloads/command') {
      return (options.onCommand ?? (() => json({ command: 'yt-dlp -- https://example.com', videos: 1 })))(
        JSON.parse(String(init?.body)) as DownloadPlan,
      )
    }
    if (path === '/api/downloads') return json({ downloads })
    const action = /^\/api\/downloads\/([^/]+)(\/retry)?$/.exec(path)
    if (action) {
      const job = downloads.find((d) => d.id === action[1])
      if (!job) return json({ detail: 'There is no download with that id.' }, 404)
      if (action[2]) Object.assign(job, { state: 'waiting', percent: 0, problem: null })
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
  it('opens on the link box once both tools are ready, with their versions in Settings', async () => {
    serverAnswers(READY)
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByRole('textbox', { name: 'Video or playlist link' })).toBeTruthy()
    expect(screen.getByText('Office PC')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Get the helper/ })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(screen.getByText('2026.11.23')).toBeTruthy()
    expect(screen.getByText('7.1.1')).toBeTruthy()
  })

  it('offers to fetch the tools when they are missing, and asks the server to', async () => {
    const fetchMock = serverAnswers(NOTHING_INSTALLED)
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText('FrostByte needs two helper tools')).toBeTruthy()
    expect(screen.getAllByText('Not installed yet')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: 'Get the helper tools' }))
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
  thumbnail: null,
  duration: 2538,
  upload_date: '2026-03-14',
  chapters: 9,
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

  it('shows what was found and the choices it offers', async () => {
    const fetchMock = serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    await lookUpLink('youtube.com/watch?v=abc')

    expect(fetchMock).toHaveBeenCalledWith('/api/lookup', expect.objectContaining({ body: JSON.stringify({ url: 'https://youtube.com/watch?v=abc' }) }))
    expect(await screen.findByText('Found a video')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Restoring a 1968 Wooden Sailboat' })).toBeTruthy()
    expect(screen.getByText('42 min 18 s')).toBeTruthy()
    expect(screen.getByText('9 chapters')).toBeTruthy()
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
  file: null,
  files: 1,
  problem: null,
  ...over,
})

const switchFor = (name: string) => screen.getByRole('switch', { name })
const checked = (element: HTMLElement) => element.getAttribute('aria-checked') === 'true'
const summaryValue = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent

describe('extras, the summary and downloading', () => {
  it('turns off extras that cannot apply and says why', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await screen.findByText('Found a video')

    expect(checked(switchFor('Details inside the file'))).toBe(true)
    expect(checked(switchFor('Skip sponsors'))).toBe(false)
    expect(screen.getByRole('group', { name: 'Subtitle languages' })).toBeTruthy()
    expect(pressed(screen.getByRole('button', { name: 'English' }))).toBe(true)

    await user.click(screen.getByRole('button', { name: /^WebM/ }))
    const cover = switchFor('Cover picture')
    expect(checked(cover)).toBe(false)
    expect((cover as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Not available for WebM files. Pick MP4 or MKV to use it.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: /^Audio only/ }))
    expect(checked(switchFor('Subtitles'))).toBe(false)
    expect(screen.getByText('Only for video files.')).toBeTruthy()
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
    expect((switchFor('Skip sponsors') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Only for YouTube videos.')).toBeTruthy()
  })

  it('sums up what is about to be saved, and downloads from the names screen', async () => {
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
    expect(summaryValue('Extras')).toBe('details, cover picture, subtitles, chapters')
    expect(summaryValue('Size')).toBe('About 3.1 GB')
    expect(summaryValue('First file')).toBe('C:\\Users\\me\\Downloads\\Restoring a 1968 Wooden Sailboat.mp4')

    await user.click(screen.getByRole('button', { name: /^Audio only/ }))
    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    expect(await screen.findByRole('heading', { name: 'Check the names before you save' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Download 1 file' }))
    expect(await screen.findByText('Added to the Downloads list.')).toBeTruthy()
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({
      kind: 'audio',
      sound: 'mp3',
      exact: null,
      extras: { details: true, cover: true, subtitles: false, subtitle_languages: [], chapters: true, sponsors: false },
      items: [
        {
          url: FOUND_VIDEO.url,
          title: FOUND_VIDEO.title,
          folders: [],
          name: 'Restoring a 1968 Wooden Sailboat',
          tags: { title: 'Restoring a 1968 Wooden Sailboat', artist: 'Harbor Light Workshop', album: '', track: null, year: '2026' },
          chapters: [],
        },
      ],
    })

    // The same names cannot go twice by accident; changing one allows it again.
    expect((screen.getByRole('button', { name: 'Added to Downloads' }) as HTMLButtonElement).disabled).toBe(true)
    await user.clear(screen.getByLabelText(/^Year/))
    await user.type(screen.getByLabelText(/^Year/), '1968')
    expect(screen.getByText(/You changed names since adding them/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Download 1 file' }) as HTMLButtonElement).disabled).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Back to settings' }))
    expect(await screen.findByText('Found a video')).toBeTruthy()
  })

  it('warns when files would get the same name, fixes it, and needs at least one video', async () => {
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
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

    expect(screen.getByRole('alert').textContent).toContain('Several files would get the same name')
    await user.click(screen.getByRole('button', { name: 'Fix it for me' }))
    expect(screen.queryByText('Several files would get the same name')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    // Both videos' details fail to load here, so they are named from the playlist.
    await user.click(await screen.findByRole('button', { name: 'Download 2 files' }))
    await screen.findByText('Added to the Downloads list.')
    expect(plans[0].items.map((i) => i.name)).toEqual(['01 - Live Part 1', '02 - Live Part 1'])

    await user.click(screen.getByRole('button', { name: 'Back to settings' }))
    await user.click(await screen.findByRole('button', { name: 'Clear all' }))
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
    await user.click(await screen.findByRole('button', { name: 'Next: check the names' }))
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

const treeText = (label = 'Folders and files') =>
  Array.from(screen.getAllByRole('group', { name: label })[0].querySelectorAll('.tree-line')).map((l) => l.textContent)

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

    // The preview reads the videos' chapters.
    await screen.findByText('01 - low tide.mp3')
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

    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    await screen.findByRole('heading', { name: 'Check the names before you save' })
    expect(screen.getByText('Artist / Album / 01 - Song', { selector: 'strong' })).toBeTruthy()

    // One artist, two spellings: one tap puts both albums in one folder.
    await user.click(screen.getByRole('button', { name: 'Use "Mara Lindqvist Trio" for both' }))
    expect(screen.queryByText('One artist, two spellings')).toBeNull()

    // A clean-up applies everywhere; a name typed by hand wins.
    await user.click(screen.getByRole('button', { name: /^Remove text in brackets/ }))
    const second = screen.getByRole('textbox', { name: 'Song 2' }) as HTMLInputElement
    expect(second.value).toBe('Salt And Brass')
    await user.clear(second)
    await user.type(second, 'Salt and Brass')
    expect(screen.getByText('Was: 02. Salt And Brass (Remastered)')).toBeTruthy()

    // The player preview follows the name being edited.
    expect(screen.getByText('Salt and Brass', { selector: 'dd' })).toBeTruthy()
    expect(screen.getByText('2 of 2', { selector: 'dd' })).toBeTruthy()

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
      tags: { title: 'Salt and Brass', artist: 'Mara Lindqvist Trio', album: 'Harbor Lights', track: 2, tracks: 2, year: '2024' },
    })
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
    expect(screen.getByText('Empty, so this folder is skipped.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^Underscore/ }))
    expect(treeText()).toEqual([
      'C:\\Users\\me\\Downloads',
      'Restoring a 1968 Wooden Sailboat',
      '2026',
      '01_The plan.mp4',
      '02_Stripping the old paint.mp4',
    ])

    await user.click(screen.getByRole('button', { name: 'Move folder 3 up' }))
    expect(treeText()[1]).toBe('2026')
    await user.click(screen.getByRole('button', { name: /^One file per video/ }))
    expect(treeText()).toEqual(['C:\\Users\\me\\Downloads', 'Restoring a 1968 Wooden Sailboat.mp4'])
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
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')

    expect(pressed(await screen.findByRole('button', { name: /^One file per video/ }))).toBe(true)
    expect(pressed(screen.getByRole('button', { name: /^One file per chapter/ }))).toBe(false)
    expect(screen.getByRole('button', { name: 'Remove Title from File name' })).toBeTruthy()
    expect(treeText()).toEqual(['C:\\Users\\me\\Downloads', 'Restoring a 1968 Wooden Sailboat - 1080p.mp4'])

    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    await screen.findByRole('heading', { name: 'Check the names before you save' })
    expect(screen.getByText('Saved as').nextElementSibling?.textContent).toBe('Restoring a 1968 Wooden Sailboat - 1080p.mp4')
    // The card is headed by the video's title, not something that reads like folders.
    expect(screen.getByText('Restoring a 1968 Wooden Sailboat', { selector: '.video-card-title' })).toBeTruthy()
    expect(screen.getByText(/^Harbor Light Workshop · 1 file/)).toBeTruthy()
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
    expect(summaryValue('First file')).toBe('C:\\Users\\me\\Downloads\\Restoring a 1968 Wooden Sailboat.mp4')
    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    expect(screen.getByText('Saved as').nextElementSibling?.textContent).toBe('Restoring a 1968 Wooden Sailboat.mp4')

    // A new link starts from the setup saved last.
    await user.click(screen.getByRole('button', { name: 'Back to settings' }))
    const box = await screen.findByRole('textbox', { name: 'Video or playlist link' })
    await user.clear(box)
    await user.type(box, 'https://www.youtube.com/watch?v=def')
    await user.click(screen.getByRole('button', { name: 'Look it up' }))
    await waitFor(() =>
      expect(summaryValue('First file')).toBe('C:\\Users\\me\\Downloads\\2026-03-14 - Restoring a 1968 Wooden Sailboat.mp4'),
    )
  })

  it('says which names make the file name and which only go inside the file', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink('https://www.youtube.com/watch?v=abc')
    await user.click(await screen.findByRole('button', { name: 'Next: check the names' }))
    await screen.findByRole('heading', { name: 'Check the names before you save' })

    // The layout is just the title, with "Details inside the file" on.
    const inName = screen.getByRole('group', { name: 'In the folder and file name' })
    const inFile = screen.getByRole('group', { name: 'Only inside the file' })
    expect(within(inName).getByLabelText('Title')).toBeTruthy()
    expect(within(inName).queryByLabelText('Channel')).toBeNull()
    expect(within(inFile).getByLabelText('Channel')).toBeTruthy()
    expect(within(inFile).getByLabelText(/^Year/)).toBeTruthy()
    expect(within(inFile).getByText('Your player shows these. They do not change the folder or file name.')).toBeTruthy()

    // With the details off, a name the layout does not use would change nothing, so it is not asked for.
    await user.click(screen.getByRole('button', { name: 'Back to settings' }))
    await user.click(await screen.findByRole('switch', { name: 'Details inside the file' }))
    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    await screen.findByRole('heading', { name: 'Check the names before you save' })
    expect(screen.queryByRole('group', { name: 'Only inside the file' })).toBeNull()
    expect(screen.queryByLabelText('Channel')).toBeNull()
    expect(screen.getByText(/"Details inside the file" is off in step 2/)).toBeTruthy()

    // A layout that uses the channel and year moves them into the name.
    await user.click(screen.getByRole('button', { name: 'Back to settings' }))
    await user.click(await screen.findByRole('button', { name: 'Channel / Title' }))
    await user.click(screen.getByRole('button', { name: 'Add to File name' }))
    await user.click(screen.getByRole('button', { name: /^\+ Year/ }))
    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    const named = await screen.findByRole('group', { name: 'In the folder and file name' })
    expect(within(named).getByLabelText('Channel')).toBeTruthy()
    expect(within(named).getByLabelText(/^Year/)).toBeTruthy()
    expect(screen.getByText('Saved as').nextElementSibling?.textContent).toBe(
      'Harbor Light Workshop\\Restoring a 1968 Wooden Sailboat - 2026.mp4',
    )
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
})

describe('presets', () => {
  const presetButton = () => screen.getByRole('button', { name: /^Preset: / })
  const saveAsPreset = () => screen.getByRole('button', { name: 'Save as a preset' }) as HTMLButtonElement

  it('matches a preset by itself, switches to Custom on a change and back again', async () => {
    const memory = freshMemory()
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink(FOUND_VIDEO.url)
    await screen.findByText('Found a video')
    expect(presetButton().textContent).toContain('Quick video')
    expect(saveAsPreset().disabled).toBe(true)

    await user.click(screen.getByRole('button', { name: /^MKV/ }))
    expect(presetButton().textContent).toContain('Custom')
    expect(saveAsPreset().disabled).toBe(false)
    await user.click(screen.getByRole('button', { name: /^MP4/ }))
    expect(presetButton().textContent).toContain('Quick video')

    await user.click(presetButton())
    expect(screen.getByRole('option', { name: /^Quick video/ }).getAttribute('aria-selected')).toBe('true')
    await user.click(screen.getByRole('option', { name: /^Music albums/ }))
    expect(presetButton().textContent).toContain('Music albums')
    expect(pressed(screen.getByRole('button', { name: /^Audio only/ }))).toBe(true)
    // This video has no chapters, so the preset's one file per chapter shows as one
    // file per video here. It is still what the preset and the setup hold.
    expect(pressed(screen.getByRole('button', { name: /^One file per video/ }))).toBe(true)
    // Kept on the computer, so it is there next time.
    await waitFor(() => expect(memory.setup.kind).toBe('audio'))
    expect(memory.setup.split).toBe(true)
  })

  it('saves the settings as a new preset, and warns before replacing one', async () => {
    const memory = freshMemory()
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink(FOUND_VIDEO.url)
    await screen.findByText('Found a video')
    await user.click(screen.getByRole('button', { name: /^MKV/ }))
    await user.click(saveAsPreset())

    expect(screen.getByText('It will contain: Video · Best · MKV · Title · saves to Downloads')).toBeTruthy()
    const name = screen.getByRole('textbox', { name: 'Name' })
    await user.type(name, 'quick video')
    expect(screen.getByText('You already have a preset called Quick video. Saving will replace it.')).toBeTruthy()
    await user.clear(name)
    await user.click(screen.getByRole('button', { name: 'Save preset' }))
    expect(screen.getByRole('alert').textContent).toBe('Give the preset a name.')

    await user.type(name, 'Archive')
    await user.type(screen.getByRole('textbox', { name: 'Short description (optional)' }), 'Keeps every extra')
    await user.click(screen.getByRole('button', { name: 'Save preset' }))
    await waitFor(() => expect(presetButton().textContent).toContain('Archive'))
    expect(presetButton().textContent).toContain('Keeps every extra')
    expect(saveAsPreset().disabled).toBe(true)
    expect(memory.presets.map((p) => p.name)).toContain('Archive')
    expect(memory.presets.find((p) => p.name === 'Archive')?.setup.container).toBe('mkv')
  })

  it('reopens with the setup and theme it was left with', async () => {
    const memory = freshMemory()
    memory.setup = { ...STARTERS[0].setup }
    memory.theme = 'mono'
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    await lookUpLink(FOUND_VIDEO.url)
    await screen.findByText('Found a video')
    expect(theme()).toBe('mono')
    expect(presetButton().textContent).toContain('Music albums')
    expect(pressed(screen.getByRole('button', { name: /^Audio only/ }))).toBe(true)
  })

  it('finds a preset by name once there are more than five', async () => {
    const memory = freshMemory()
    for (const name of ['Talks', 'Concerts', 'Cartoons']) {
      memory.presets.push({ id: name, name, description: '', setup: { ...memory.setup, quality: '720', file: ['year'] } })
    }
    serverAnswers(READY, { memory, onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink(FOUND_VIDEO.url)
    await screen.findByText('Found a video')
    await user.click(presetButton())
    await user.type(screen.getByRole('textbox', { name: 'Find a preset' }), 'phone')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Small phone copies480p to save space'])
    await user.type(screen.getByRole('textbox', { name: 'Find a preset' }), 'zzz')
    expect(screen.getByText('No preset has that in its name.')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('renames, describes and deletes presets in Settings, keeping at least one', async () => {
    const memory = freshMemory()
    serverAnswers(READY, { memory })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('textbox', { name: 'Video or playlist link' })
    await user.click(screen.getByRole('button', { name: 'Settings' }))

    expect(pressed(screen.getByRole('button', { name: /^Quick video/ }))).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Rename or describe Small phone copies' }))
    expect(screen.getByText('Contains: Video · 480p · MP4 · Title · saves to Downloads')).toBeTruthy()
    const name = screen.getByRole('textbox', { name: 'Name' })
    await user.clear(name)
    await user.type(name, 'Music albums')
    const editor = screen.getByText(/^Contains:/).closest('form') as HTMLElement
    await user.click(within(editor).getByRole('button', { name: 'Done' }))
    expect(within(editor).getByRole('alert').textContent).toBe('You already have a preset called Music albums. Choose another name.')
    await user.clear(name)
    await user.type(name, 'Phone')
    await user.click(within(editor).getByRole('button', { name: 'Done' }))
    expect(await screen.findByRole('button', { name: /^Phone/ })).toBeTruthy()
    expect(memory.presets.find((p) => p.id === 'small')?.name).toBe('Phone')

    // Using a preset from here fills in the settings.
    await user.click(screen.getByRole('button', { name: /^Phone/ }))
    await waitFor(() => expect(memory.setup.quality).toBe('480'))

    await user.click(screen.getByRole('button', { name: 'Delete the preset Phone' }))
    await user.click(await screen.findByRole('button', { name: 'Delete the preset Music albums' }))
    const last = (await screen.findByRole('button', { name: 'Delete the preset Quick video' })) as HTMLButtonElement
    expect(last.disabled).toBe(true)
    expect(memory.presets.map((p) => p.name)).toEqual(['Quick video'])
    expect(screen.getByText('Starts fresh each time')).toBeTruthy()
  })

  it('says on the names screen which preset the clean-ups belong to', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO) })
    const user = await lookUpLink(FOUND_VIDEO.url)
    await user.click(await screen.findByRole('button', { name: 'Next: check the names' }))
    expect(await screen.findByText('These settings are your preset Quick video.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /^Remove text in brackets/ }))
    expect(screen.getByText('These settings do not match a saved preset.')).toBeTruthy()
    expect(saveAsPreset().disabled).toBe(false)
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
    await user.click(screen.getByRole('button', { name: /^Saving to/ }))
    expect(pressed(screen.getByRole('button', { name: /^Downloads/ }))).toBe(true)
    expect((screen.getByRole('button', { name: 'Remove Downloads from the list' }) as HTMLButtonElement).disabled).toBe(true)

    const name = screen.getByRole('textbox', { name: 'Name' })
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
    expect((name as HTMLInputElement).value).toBe('')
    expect(summaryValue('First file')).toBe('D:\\Media\\Films\\Restoring a 1968 Wooden Sailboat.mp4')
    // A different place makes these settings Custom.
    expect(screen.getByRole('button', { name: /^Preset: / }).textContent).toContain('Custom')

    await user.click(screen.getByRole('button', { name: 'Next: check the names' }))
    await user.click(await screen.findByRole('button', { name: 'Download 1 file' }))
    await waitFor(() => expect(plans).toHaveLength(1))
    expect(plans[0].place).toBe('place1')

    await user.click(screen.getByRole('button', { name: 'Remove Films from the list' }))
    await waitFor(() => expect(pressed(screen.getByRole('button', { name: /^Downloads/ }))).toBe(true))
    expect(screen.queryByRole('button', { name: /^Films/ })).toBeNull()
    expect(memory.places.map((p) => p.name)).toEqual(['Downloads'])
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
    expect(screen.getByText('Only the computer running FrostByte can change these settings.')).toBeTruthy()
    expect(screen.getByText('Phones need a PIN to open FrostByte.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove PIN' })).toBeNull()
    expect(screen.getByText('Add FrostByte to your home screen')).toBeTruthy()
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
  it('pins the first file to the bottom, with details in a sheet', async () => {
    serverAnswers(READY, { onLookup: () => json(FOUND_VIDEO), onDownload: () => json({ added: [job({})] }, 202) })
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
    expect(within(sheet).getByRole('group', { name: 'Folders and files' })).toBeTruthy()
    expect(within(sheet).getByRole('button', { name: 'Show the yt-dlp command' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Ready to go' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Next: check names' }))
    expect(await screen.findByRole('heading', { name: 'Check the names before you save' })).toBeTruthy()
  })

  it('shows the name being fixed in the bar, and downloads from it', async () => {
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
    await user.click(await screen.findByRole('button', { name: 'Next: check names' }))
    await screen.findByRole('heading', { name: 'Check the names before you save' })
    expect(screen.queryByRole('heading', { name: 'Folders and files' })).toBeNull()

    const bar = screen.getByRole('group', { name: 'Preview of the name you are on' })
    expect(within(bar).getByText('0 changed')).toBeTruthy()
    const title = screen.getByLabelText(/^Title/)
    await user.clear(title)
    await user.type(title, 'Sailboat')
    expect(within(bar).getByText('1 changed')).toBeTruthy()
    expect(within(bar).getByText('Sailboat.mp4').className).toContain('tone-ok')

    await user.click(screen.getByRole('button', { name: 'See all folders' }))
    const sheet = screen.getByRole('region', { name: 'Folders and files' })
    expect(within(sheet).getByText('Changed names are marked')).toBeTruthy()
    await user.click(within(sheet).getByRole('button', { name: 'Undo all changes' }))
    expect(screen.getByRole('button', { name: 'Hide' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Hide' }))
    expect(within(screen.getByRole('group', { name: 'Preview of the name you are on' })).getByText('0 changed')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(await screen.findByText('Added to the Downloads list.')).toBeTruthy()
    expect(plans).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Added' }) as HTMLButtonElement).disabled).toBe(true)

    // The bar's own back button, under the thumb.
    const backs = screen.getAllByRole('button', { name: 'Back to settings' })
    await user.click(backs[backs.length - 1])
    expect(await screen.findByText('Found a video')).toBeTruthy()
  })
})

describe('updating the downloader', () => {
  it('says when a newer yt-dlp is out and updates it from Settings', async () => {
    const outdated: Health = {
      ...READY,
      tools: { ...READY.tools, ytdlp: { ...READY.tools.ytdlp, latest: '2026.12.01', update_available: true } },
    }
    const fetchMock = serverAnswers(outdated)
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByText('A newer yt-dlp is out: 2026.12.01.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Update downloader' }))
    expect(fetchMock).toHaveBeenCalledWith('/api/tools/update', expect.objectContaining({ method: 'POST' }))
  })

  it('explains when it cannot update now', async () => {
    const fetchMock = serverAnswers(READY)
    const fallback = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) =>
      path === '/api/tools/update' ? json({ detail: 'Wait for the downloads to finish, then update yt-dlp.' }, 409) : fallback(path, init),
    )
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    await user.click(await screen.findByRole('button', { name: 'Update downloader' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Wait for the downloads to finish, then update yt-dlp.')
  })
})
