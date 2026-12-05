import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import type { Health } from './api.ts'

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

function serverAnswers(health: Health) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(health), { status: 200 }))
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
