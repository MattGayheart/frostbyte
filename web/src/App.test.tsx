import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import type { Health, Settings } from './api.ts'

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

/**
 * Pretend to be the server. Settings requests get `settings` (or what `onSave`
 * returns for a save); everything else gets `health`.
 */
function serverAnswers(
  health: Health,
  settings: Settings = SETTINGS,
  onSave: (body: { port: number }) => Response = (body) => json({ ...settings, ...body }),
) {
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/settings') {
      if (init?.method === 'PUT') return onSave(JSON.parse(String(init.body)) as { port: number })
      return json(settings)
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
  it('shows the versions the server found', async () => {
    serverAnswers(READY)
    render(<App />)
    expect(await screen.findByText('FrostByte is set up')).toBeTruthy()
    expect(screen.getByText('2026.11.23')).toBeTruthy()
    expect(screen.getByText('7.1.1')).toBeTruthy()
    expect(screen.getByText('Office PC')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Get the helper/ })).toBeNull()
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
    serverAnswers(READY, SETTINGS, () =>
      json({ detail: 'Another program on this computer is already using port 9000. Choose a different one.' }, 409),
    )
    const { user, field } = await openSettings()
    await user.clear(field)
    await user.type(field, '9000')
    await user.click(screen.getByRole('button', { name: 'Save port' }))

    expect((await screen.findByRole('alert')).textContent).toContain('already using port 9000')
  })
})
