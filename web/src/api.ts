// What the server tells the web screens. Mirrors server/frostbyte/app.py.

export type ToolState = 'ready' | 'missing' | 'broken'
export type DownloadState = 'idle' | 'waiting' | 'downloading' | 'unpacking' | 'done' | 'failed'

export interface ToolDownload {
  state: DownloadState
  received: number
  total: number
  error: string | null
  detail: string | null
}

export interface ToolStatus {
  key: string
  name: string
  state: ToolState
  version: string | null
  path: string | null
  source: 'custom' | 'app' | 'system' | null
  can_download: boolean
  help: string | null
  download: ToolDownload
}

export interface Health {
  app: { name: string; version: string }
  ready: boolean
  fetching: boolean
  tools: { ytdlp: ToolStatus; ffmpeg: ToolStatus }
  saving_to: { computer: string; folder: string }
}

async function request(path: string, init?: RequestInit): Promise<Health> {
  const response = await fetch(path, init)
  if (!response.ok) {
    throw new Error(`FrostByte answered with an error (${response.status}).`)
  }
  return (await response.json()) as Health
}

export function getHealth(): Promise<Health> {
  return request('/api/health')
}

/** Ask the server to download whichever helper tools are missing. */
export function fetchTools(): Promise<Health> {
  return request('/api/tools/fetch', { method: 'POST' })
}

export function isBusy(tool: ToolStatus): boolean {
  return ['waiting', 'downloading', 'unpacking'].includes(tool.download.state)
}

export interface Settings {
  /** The port saved in Settings. FrostByte uses it the next time it starts. */
  port: number
  /** The port FrostByte is answering on right now. */
  running_port: number
  default_port: number
  min_port: number
  max_port: number
}

export function getSettings(): Promise<Settings> {
  return send<Settings>('/api/settings')
}

/** Save settings. Rejects with the server's own explanation when it refuses. */
export function saveSettings(change: { port: number }): Promise<Settings> {
  return send<Settings>('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  })
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (!response.ok) {
    let message = `FrostByte answered with an error (${response.status}).`
    try {
      const body = (await response.json()) as { detail?: unknown }
      if (typeof body.detail === 'string') message = body.detail
    } catch {
      // Keep the general message.
    }
    throw new Error(message)
  }
  return (await response.json()) as T
}
