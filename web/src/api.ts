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
