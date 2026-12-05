import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import type { DownloadPlan, Found, Health, Job, Settings } from './api.ts'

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
  saving_to: { computer: 'Office PC', folder: 'C:\\Users\\me\\Downloads' },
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
  running_port: 8787,
  default_port: 8787,
  min_port: 1024,
  max_port: 65535,
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

interface ServerOptions {
  settings?: Settings
  onSave?: (body: { port: number }) => Response
  onLookup?: (body: { url: string }) => Response
  /** The Downloads list the server holds. Tests may change it between requests. */
  downloads?: Job[]
  onDownload?: (plan: DownloadPlan) => Response
  onCommand?: (plan: DownloadPlan) => Response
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
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/settings') {
      if (init?.method === 'PUT') return onSave(JSON.parse(String(init.body)) as { port: number })
      return json(settings)
    }
    if (path === '/api/lookup') return onLookup(JSON.parse(String(init?.body)) as { url: string })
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
    { index: 1, title: 'Harbor Lights (Full Album)', duration: 100, url: 'a', available: true },
    { index: 2, title: 'Northern Line (Full Album)', duration: 100, url: 'b', available: true },
    { index: 3, title: '[Private video]', duration: null, url: 'c', available: false },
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

  it('sums up what is about to be saved and sends the plan', async () => {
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
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(await screen.findByText(/to the Downloads list/)).toBeTruthy()
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({
      kind: 'audio',
      sound: 'mp3',
      exact: null,
      extras: { details: true, cover: true, subtitles: false, subtitle_languages: [], chapters: true, sponsors: false },
      items: [{ url: FOUND_VIDEO.url, title: FOUND_VIDEO.title, folders: [], name: 'Restoring a 1968 Wooden Sailboat' }],
    })
  })

  it('names playlist files apart and needs at least one video', async () => {
    const plans: DownloadPlan[] = []
    serverAnswers(READY, {
      onLookup: () =>
        json({
          ...FOUND_PLAYLIST,
          entries: [
            { index: 1, title: 'Live: Part 1?', duration: 100, url: 'a', available: true },
            { index: 2, title: 'Live: Part 1', duration: 100, url: 'b', available: true },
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

    await user.click(screen.getByRole('button', { name: 'Download' }))
    await screen.findByText(/to the Downloads list/)
    expect(plans[0].items.map((i) => i.name)).toEqual(['Live Part 1', 'Live Part 1 (2)'])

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
    await user.click(await screen.findByRole('button', { name: 'Download' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Two files would get the same name.')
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
