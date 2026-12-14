// What the server tells the web screens. Mirrors server/frostbyte/app.py.

export type ToolState = 'ready' | 'missing' | 'broken'
export type DownloadState = 'idle' | 'waiting' | 'downloading' | 'unpacking' | 'done' | 'failed'

export interface ToolDownload {
  state: DownloadState
  received: number
  total: number
  error: string | null
  detail: string | null
  /** After an update: "Updated yt-dlp to …" or "yt-dlp is up to date (…)". */
  note?: string | null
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
  /** The newest yt-dlp published, once FrostByte has checked. */
  latest?: string | null
  update_available?: boolean
}

/** A newer FrostByte than the one running, from its releases on GitHub. */
export interface AppUpdate {
  version: string
  /** The release page: what is new, and the downloads. */
  url: string
  /** The person said "Not now" to this version. */
  dismissed: boolean
}

export interface Health {
  app: {
    name: string
    version: string
    /** True for the downloaded app, false when running from the source code. */
    packaged: boolean
    /** A newer FrostByte to tell the person about, or null. */
    update: AppUpdate | null
  }
  ready: boolean
  fetching: boolean
  tools: { ytdlp: ToolStatus; ffmpeg: ToolStatus; deno: ToolStatus }
  /** The computer running FrostByte, and the save location in use. */
  saving_to: { computer: string; name: string; folder: string }
  /** True when this page is open on the computer FrostByte runs on. */
  here: boolean
  /**
   * True when FrostByte runs as a server with nobody at it, such as in Docker on
   * a NAS: every device that got in may change its settings, and nothing opens on it.
   */
  server?: boolean
}

/** Whether this device may change FrostByte's settings: the computer itself, or any device when it runs as a server. */
export function inCharge(health: Health): boolean {
  return health.here || !!health.server
}

/** Sent when the server asks this device for the PIN, for instance after the PIN was changed. */
export const LOCKED_EVENT = 'frostbyte:locked'

function noticeLocked(response: Response) {
  if (response.status === 401) window.dispatchEvent(new Event(LOCKED_EVENT))
}

async function request(path: string, init?: RequestInit): Promise<Health> {
  const response = await fetch(path, init)
  noticeLocked(response)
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

/** Fetch the newest yt-dlp. Rejects with the server's reason when it cannot now. */
export function updateDownloader(): Promise<Health> {
  return send<Health>('/api/tools/update', { method: 'POST' })
}

export function isBusy(tool: ToolStatus): boolean {
  return ['waiting', 'downloading', 'unpacking'].includes(tool.download.state)
}

/** A browser FrostByte can sign in to sites through (yt-dlp's --cookies-from-browser). */
export interface SigninBrowser {
  /** The name yt-dlp knows it by, such as "firefox". */
  key: string
  name: string
  /** It has been used on this computer. */
  found: boolean
  /** It keeps its sign-ins where yt-dlp reads them without trouble (Firefox, Safari). */
  easy: boolean
}

export interface StartWithComputer {
  /** Only the packaged app can; a copy run from the source code cannot. */
  available: boolean
  on: boolean
  /** On, but for a FrostByte in another folder: its program. */
  elsewhere: string | null
  system: 'windows' | 'mac' | 'linux'
}

export interface Settings {
  /** The port saved in Settings. FrostByte uses it the next time it starts. */
  port: number
  theme: 'color' | 'mono'
  /** The browser whose sign-ins FrostByte uses, or null for none. */
  signin_browser: string | null
  /** The browsers on this computer, and the chosen one. */
  browsers: SigninBrowser[]
  /** Look for a newer FrostByte every 6 hours. */
  check_updates: boolean
  /** Fetch newer helper tools by themselves, while nothing is downloading. */
  auto_update_tools: boolean
  /** Say when downloads finish, and when watched channels have something new. */
  notifications: boolean
  /**
   * The webhook they are also posted to, as Discord messages: only enough to
   * recognise it, such as "discord.com …x9Qz". Null when there is none.
   */
  webhook: string | null
  /** How many downloads run at the same time, or 0 for all of them. */
  downloads_at_once: number
  /** Add a download's details, subtitles and cover in one copy of the file, not one copy each. */
  one_step_finish: boolean
  /** The most all downloads together may use, in MB/s, or 0 for no limit. */
  speed_limit: number
  /** "Pause between downloads": wait between them, so a site is less likely to take FrostByte for a bot. Off at first. */
  pause_between: boolean
  /** How long, in seconds. Kept while the pause is off. */
  pause_seconds: number
  /** The length Settings suggests, in seconds. */
  recommended_pause: number
  /** Whether the FrostByte app starts with the computer. */
  start_with_computer: StartWithComputer
  /** The port FrostByte is answering on right now. */
  running_port: number
  default_port: number
  min_port: number
  max_port: number
}

/** A notification FrostByte sent, for the page to show when there is no icon next to the clock to. */
export interface NotificationEvent {
  id: number
  title: string
  message: string
}

export interface Notifications {
  /** True when the icon next to the clock shows them, so the page need not. */
  system: boolean
  /** The number of the newest one sent, or 0. */
  latest: number
  events: NotificationEvent[]
}

export function getNotifications(after = 0): Promise<Notifications> {
  return send<Notifications>(`/api/notifications?after=${after}`)
}

/** Post a test message to this webhook, or to the saved one. Fails with what went wrong. */
export function testWebhook(webhook?: string): Promise<{ sent: boolean }> {
  return send<{ sent: boolean }>('/api/notifications/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(webhook === undefined ? {} : { webhook }),
  })
}

/** Stop FrostByte. Only on the computer it runs on. */
export function quitFrostByte(): Promise<{ quitting: boolean }> {
  return send<{ quitting: boolean }>('/api/quit', { method: 'POST' })
}

export function getSettings(): Promise<Settings> {
  return send<Settings>('/api/settings')
}

/** Save settings. Rejects with the server's own explanation when it refuses. */
export function saveSettings(change: {
  port?: number
  theme?: 'color' | 'mono'
  signin_browser?: string | null
  check_updates?: boolean
  auto_update_tools?: boolean
  notifications?: boolean
  /** A webhook to post notifications to as well, or null for none. */
  webhook?: string | null
  downloads_at_once?: number
  one_step_finish?: boolean
  speed_limit?: number
  pause_between?: boolean
  pause_seconds?: number
  start_with_computer?: boolean
  /** "Not now" for this newer FrostByte. */
  dismiss_update?: string
}): Promise<Settings> {
  return send<Settings>('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  })
}

/** What the server said no with, and its status, such as 409 for "already there". */
export class ServerSaid extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function send<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  noticeLocked(response)
  if (!response.ok) {
    let message = `FrostByte answered with an error (${response.status}).`
    try {
      const body = (await response.json()) as { detail?: unknown }
      if (typeof body.detail === 'string') message = body.detail
    } catch {
      // Keep the general message.
    }
    throw new ServerSaid(message, response.status)
  }
  return (await response.json()) as T
}

// --- Looking up a link. Mirrors server/frostbyte/lookup.py. ---

export interface QualityOption {
  /** "best", or the highest picture size it allows: "1080", "720" or "480". */
  id: string
  /** The picture's "p" number, such as 1080. Null when the site does not say. */
  height: number | null
  fps: number | null
  /** Estimated size for the video the formats came from. */
  bytes: number | null
}

export type SoundChoice = 'mp3' | 'm4a' | 'opus' | 'flac'

export interface AudioOptions {
  /** The original sound's codec, such as "Opus". Null when the site does not say. */
  codec: string | null
  kbps: number | null
  choices: { id: SoundChoice; original: boolean; bytes: number | null }[]
}

export interface FormatRow {
  id: string
  kind: 'video' | 'audio'
  quality: string
  made_with: string
  bytes: number | null
}

export interface MediaOptions {
  /** Length of the video these options were read from, used to scale sizes. */
  duration: number | null
  qualities: QualityOption[]
  audio: AudioOptions | null
  formats: FormatRow[]
  /** Subtitle languages of the video these options were read from. */
  subtitles: string[]
}

export interface PlaylistEntry {
  index: number
  title: string
  channel: string | null
  duration: number | null
  url: string | null
  available: boolean
}

export interface Found {
  kind: 'video' | 'playlist'
  url: string
  site: string | null
  title: string
  channel: string | null
  thumbnail: string | null
  duration: number | null
  /** YYYY-MM-DD */
  upload_date: string | null
  chapters: number | null
  /** Language codes, such as "en". */
  subtitles: string[]
  entries: PlaylistEntry[]
  /** Null when FrostByte could not read the formats. */
  media: MediaOptions | null
  /** What names are built from. A playlist's videos are looked up one by one with lookUpDetails. */
  details: VideoDetails | null
}

export interface Chapter {
  title: string
  /** Seconds from the start. */
  start: number
  end: number
}

/** One video's details for building names and tags. Mirrors lookup.naming_details. */
export interface VideoDetails {
  url: string
  title: string
  channel: string | null
  /** YYYY-MM-DD */
  upload_date: string | null
  /** The release year, when the site gives one apart from the upload date. */
  release_year: string | null
  chapters: Chapter[]
  /** The genre, on the few sites that give one. */
  genre?: string | null
  /** The description, which yt-dlp writes into the file. */
  description?: string | null
}

/** What went wrong, worded for people. Mirrors server/frostbyte/errors.py. */
export interface Problem {
  what: string
  todo: string
  details: string
  retry: boolean
  /**
   * Waiting a while could fix it by itself: the site said slow down, or could not be
   * reached, or the drive is full and the download waits for room.
   */
  wait?: 'slow' | 'offline' | 'space' | null
}

export class LookupFailed extends Error {
  problem: Problem
  constructor(problem: Problem) {
    super(problem.what)
    this.problem = problem
  }
}

/** Mirrors errors.BAD_LINK on the server, so a bad link is caught without asking it. */
export const BAD_LINK: Problem = {
  what: 'That does not look like a link',
  todo: "Copy the address from your browser's address bar. It should start with https://",
  details: '',
  retry: false,
}

export const NOT_ANSWERING: Problem = {
  what: 'FrostByte is not answering',
  todo: 'Make sure it is still running on the computer, then try again.',
  details: '',
  retry: true,
}

/** Look up a link. Rejects with LookupFailed, which says what went wrong. */
export async function lookUp(url: string): Promise<Found> {
  let response: Response
  try {
    response = await fetch('/api/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
  } catch {
    throw new LookupFailed(NOT_ANSWERING)
  }
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // Handled below.
  }
  if (response.ok && body) return body as Found
  const detail = (body as { detail?: Partial<Problem> } | null)?.detail
  if (detail && typeof detail === 'object' && detail.what) {
    throw new LookupFailed({ what: detail.what, todo: detail.todo ?? '', details: detail.details ?? '', retry: !!detail.retry })
  }
  throw new LookupFailed({ ...NOT_ANSWERING, what: `FrostByte answered with an error (${response.status})` })
}

/** Look up one video's details for names and tags. Rejects with LookupFailed. */
export function lookUpDetails(url: string): Promise<VideoDetails> {
  return call('/api/lookup/details', asJson({ url }))
}

// --- Downloading. Mirrors server/frostbyte/plan.py and jobs.py. ---

export interface ExtrasPlan {
  details: boolean
  cover: boolean
  subtitles: boolean
  subtitle_languages: string[]
  chapters: boolean
  sponsors: boolean
  sponsor_segments: string[]
}

/** What a player shows. Mirrors plan.Tags. */
export interface Tags {
  title: string
  artist: string
  album: string
  album_artist: string
  track: number | null
  tracks: number | null
  /** "1", or "1/2". */
  disc: string
  year: string
  /** Left out to keep what yt-dlp wrote; empty to take it out of the file. */
  genre?: string
  comment?: string
  description?: string
}

export interface ChapterFile {
  start: number
  end: number
  folders: string[]
  name: string
  tags: Tags | null
  /** The person chose Replace for a file that is already there. */
  replace?: boolean
}

export interface PlanItem {
  /** Only this piece of the video, in seconds; no end means to the end. */
  part?: { start: number; end: number | null } | null
  url: string
  title: string
  /** Folders inside the save location, outermost first. */
  folders: string[]
  /** The file name without its extension. */
  name: string
  tags: Tags | null
  /** One file per chapter, when the video is split. Empty for one file per video. */
  chapters: ChapterFile[]
  /** The person chose Replace for a file that is already there. */
  replace?: boolean
  /** About how many bytes, for the Downloads list until yt-dlp says. */
  size?: number | null
}

/** A file FrostByte saved before, and that is still there. */
export interface EarlierSave {
  /** The full path it was saved to. */
  file: string
  /** When, in seconds since 1970. */
  saved_at: number
}

/** One of a plan's files that is already there, or whose link was saved before. Mirrors library.check. */
export interface FileCheck {
  /** Its item in the plan. */
  item: number
  /** Its chapter in that item, for a video split into chapters. */
  chapter: number | null
  title: string
  /** Inside the save location, with its extension. */
  file: string
  /** A file with this name is already there. */
  there: boolean
  /** A name nothing has yet, to keep both: "Name (2)". */
  free_name: string | null
  /** Earlier saves of the same link (and chapter) whose file is still there, newest first. */
  earlier: EarlierSave[]
}

export interface DownloadPlan {
  kind: 'video' | 'audio'
  quality: string
  container: string
  sound: SoundChoice
  exact: string | null
  extras: ExtrasPlan
  /** The save location's id. The server looks up its folder. */
  place: string | null
  /** What was looked up, such as the playlist's name: its downloads show together under it. */
  title?: string | null
  items: PlanItem[]
}

export type JobState = 'waiting' | 'downloading' | 'finishing' | 'done' | 'failed'

export interface Job {
  id: string
  title: string
  /** "Video · 1080p · MP4" */
  what: string
  state: JobState
  percent: number
  speed: number | null
  eta: number | null
  /** The finishing step running now, such as "Merger". */
  step: string | null
  /** While the sound is converted: how far along, 0 to 100. Null for every other step. */
  step_percent: number | null
  /** While the sound is converted: about how many seconds are left. */
  step_eta: number | null
  /** Where the file was saved, once it is. The first one, when it was split. */
  file: string | null
  /** How many files were saved. */
  files: number
  /**
   * Set while a download is paused after a problem a wait may fix (the problem
   * says which): when it tries again by itself, in seconds since 1970.
   */
  retry_at: number | null
  /** How many times it has tried again by itself. */
  retries: number
  problem: Problem | null
  /** Paused by the person: it keeps its place and does not start until resumed. */
  held: boolean
  /** Bytes: about, from Ready to go, until yt-dlp says (`size_exact`). Null when neither knew. */
  size: number | null
  size_exact: boolean
  /** Downloads started together (a playlist, or a watch's new videos) share one. */
  batch: string
  /** What they were started from, such as the playlist's name. Empty when not known. */
  batch_title: string
}

/** The Downloads list, and whether "Pause all" is on. */
export interface DownloadsAnswer {
  downloads: Job[]
  paused: boolean
}

export type MoveTo = 'up' | 'down' | 'top' | 'bottom'

/** Send a request and return its JSON, or throw LookupFailed with the server's explanation. */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    throw new LookupFailed(NOT_ANSWERING)
  }
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    // Handled below.
  }
  if (response.ok) return body as T
  const detail = (body as { detail?: unknown } | null)?.detail
  if (detail && typeof detail === 'object' && 'what' in detail) {
    const d = detail as Partial<Problem>
    throw new LookupFailed({ what: d.what ?? '', todo: d.todo ?? '', details: d.details ?? '', retry: !!d.retry })
  }
  throw new LookupFailed({
    ...NOT_ANSWERING,
    what: typeof detail === 'string' ? detail : `FrostByte answered with an error (${response.status})`,
  })
}

const asJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

/** Add a plan's videos to the download queue. */
export function startDownload(plan: DownloadPlan): Promise<{ added: Job[] }> {
  return call('/api/downloads', asJson(plan))
}

/** The yt-dlp command FrostByte would run for the plan's first video. */
export function commandFor(plan: DownloadPlan): Promise<{ command: string; videos: number; split: boolean }> {
  return call('/api/downloads/command', asJson(plan))
}

export function getDownloads(): Promise<DownloadsAnswer> {
  return call('/api/downloads')
}

/** "Pause all" and "Resume all". Paused downloads keep what they have. */
export function pauseQueue(paused: boolean): Promise<DownloadsAnswer> {
  return call('/api/downloads/queue', { ...asJson({ paused }), method: 'PUT' })
}

/** "Cancel all": every download that has not finished comes off the list. Saved and failed ones stay. */
export function cancelAll(): Promise<DownloadsAnswer & { cancelled: number }> {
  return call('/api/downloads/cancel', { method: 'POST' })
}

/** Pause one download, or let it go on. */
export function holdDownload(id: string, held: boolean): Promise<DownloadsAnswer> {
  return call(`/api/downloads/${encodeURIComponent(id)}/${held ? 'pause' : 'resume'}`, { method: 'POST' })
}

/** Move a waiting download up or down the list, or to the top so it goes next. */
export function moveDownload(id: string, where: MoveTo): Promise<DownloadsAnswer> {
  return call(`/api/downloads/${encodeURIComponent(id)}/move`, asJson({ where }))
}

export function retryDownload(id: string): Promise<{ downloads: Job[] }> {
  return call(`/api/downloads/${encodeURIComponent(id)}/retry`, { method: 'POST' })
}

/** Which of a plan's files are already there, and which links were saved before. Changes nothing. */
/** Room on the save location's drive. Mirrors space.report on the server. */
export interface Room {
  /** "C:" on Windows. */
  drive: string
  /** Bytes free, or null when it cannot be read. */
  free: number | null
  /** Below low_bytes free, downloads wait for room. */
  low: boolean
  low_bytes: number
}

export function checkFiles(plan: DownloadPlan): Promise<{ files: FileCheck[]; room?: Room }> {
  return call('/api/downloads/check', asJson(plan))
}

/** Take finished downloads off the list. Their files stay where they are. */
export function clearFinished(): Promise<{ cleared: number; downloads: Job[] }> {
  return call('/api/downloads/clear', { method: 'POST' })
}

export function removeDownload(id: string): Promise<{ downloads: Job[] }> {
  return call(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Open the file manager on the computer at a saved download's file. Only on that computer. */
export function showDownload(id: string): Promise<{ shown: boolean }> {
  return call(`/api/downloads/${encodeURIComponent(id)}/show`, { method: 'POST' })
}

/** Open a saved download in the computer's own app for it. Only on the computer FrostByte runs on. */
export function openDownload(id: string): Promise<{ opened: boolean }> {
  return call(`/api/downloads/${encodeURIComponent(id)}/open`, { method: 'POST' })
}

/** The saved download itself, for a phone to play or keep. */
export const downloadFileUrl = (id: string) => `/api/downloads/${encodeURIComponent(id)}/file`

// --- The Saved files page. Mirrors library.saved in server/frostbyte/library.py. ---

export interface SavedFile {
  /** Its row in the record, for opening it. */
  id: number
  path: string
  name: string
  folder: string
  /** The link it was saved from. */
  source: string
  /** The chapter's start, for one file of a video split into chapters. */
  chapter: number | null
  /** The link's title. */
  title: string
  /** "Audio · MP3" */
  what: string
  /** The file's own extension, such as "MP3". */
  format: string
  /** Seconds since 1970. */
  saved_at: number
  /** False once the file has been moved or deleted. */
  there: boolean
}

export interface SavedList {
  /** How many files were saved in all. */
  total: number
  /** How many of them the search and filters match. */
  matching: number
  /** One page of the matching ones, newest first. */
  files: SavedFile[]
  formats: string[]
  kinds: ('video' | 'audio')[]
}

export interface SavedQuery {
  search?: string
  kind?: 'video' | 'audio' | null
  format?: string | null
  offset?: number
}

/** Every file FrostByte saved, newest first, a page at a time. */
export function listSaved(query: SavedQuery = {}): Promise<SavedList> {
  const params = new URLSearchParams()
  if (query.search?.trim()) params.set('search', query.search.trim())
  if (query.kind) params.set('kind', query.kind)
  if (query.format) params.set('format', query.format)
  if (query.offset) params.set('offset', String(query.offset))
  const text = params.toString()
  return call(text ? `/api/saved?${text}` : '/api/saved')
}

/** Open the file manager on the computer at a saved file. Only on that computer. */
export function showSaved(path: string): Promise<{ shown: boolean }> {
  return call('/api/saved/show', asJson({ path }))
}

/** Open a saved file in the computer's own app for it. Only on the computer FrostByte runs on. */
export function openSaved(id: number): Promise<{ opened: boolean }> {
  return call(`/api/saved/${id}/open`, { method: 'POST' })
}

/** The saved file itself, for a phone to play or keep. */
export const savedFileUrl = (id: number) => `/api/saved/${id}/file`

// --- The folder browser. Mirrors server/frostbyte/folders.py. ---

export interface FolderLink {
  name: string
  path: string
}

export interface FolderListing {
  path: string
  name: string
  /** Null at the top of a drive. */
  parent: string | null
  folders: FolderLink[]
  /** Subfolders past the first 500, which are not listed. */
  more: number
  /** The usual folders, then the drives. */
  shortcuts: FolderLink[]
}

/** A folder's subfolders on the computer, starting in the home folder. Only on that computer. */
export function listFolders(path?: string): Promise<FolderListing> {
  return call(path ? `/api/folders?${new URLSearchParams({ path })}` : '/api/folders')
}

// --- What is remembered. Mirrors server/frostbyte/memory.py. ---

export type PieceName = 'artist' | 'title' | 'movie' | 'track' | 'song' | 'year' | 'date' | 'playlist' | 'plnum' | 'quality'

/** The setup: steps 1 to 3 with the name clean-ups and the save location, as the server keeps them. */
export interface SetupWire {
  kind: 'video' | 'audio'
  quality: 'best' | '1080' | '720' | '480'
  container: 'mp4' | 'mkv' | 'webm'
  sound: SoundChoice
  extras: {
    details: boolean
    cover: boolean
    subtitles: boolean
    subtitle_languages: string[] | null
    chapters: boolean
    sponsors: boolean
    sponsor_segments: string[]
  }
  split: boolean
  folders: PieceName[][]
  file: PieceName[]
  separator: ' - ' | '_' | ' '
  cleanups: { numbers: boolean; brackets: boolean; capitals: boolean; replacements: { find: string; replace: string }[] }
  place: string
}

export interface Place {
  id: string
  name: string
  path: string
}

export interface Remembered {
  setup: SetupWire
  places: Place[]
  theme: 'color' | 'mono'
}

const jsonBody = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export function getRemembered(): Promise<Remembered> {
  return send<Remembered>('/api/remembered')
}

/** Save the setup in use. keepalive lets it finish while the page closes. */
export function saveSetup(setup: SetupWire, keepalive = false): Promise<{ setup: SetupWire }> {
  return send<{ setup: SetupWire }>('/api/setup', { ...jsonBody('PUT', setup), keepalive })
}

export function addPlace(name: string, path: string): Promise<{ places: Place[]; added: string }> {
  return send('/api/places', jsonBody('POST', { name, path }))
}

export function removePlace(id: string): Promise<{ places: Place[]; setup: SetupWire }> {
  return send(`/api/places/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// --- Phones on the home network. Mirrors the network routes in app.py. ---

export interface Access {
  /** True on the computer running FrostByte. */
  local: boolean
  /** True when this device must give the PIN first. */
  pin_needed: boolean
}

/** Whether this device may use FrostByte yet. Any odd answer counts as yes: the server still checks every request. */
export async function getAccess(): Promise<Access> {
  try {
    const response = await fetch('/api/access')
    const body = (await response.json()) as Partial<Access>
    return { local: body.local !== false, pin_needed: body.pin_needed === true }
  } catch {
    return { local: true, pin_needed: false }
  }
}

/** Give the PIN. Rejects with the server's explanation when it is wrong. */
export async function unlock(pin: string): Promise<void> {
  const response = await fetch('/api/unlock', jsonBody('POST', { pin }))
  if (response.ok) return
  let message = 'Could not check the PIN. Try again.'
  try {
    const body = (await response.json()) as { detail?: unknown }
    if (typeof body.detail === 'string') message = body.detail
  } catch {
    // Keep the general message.
  }
  throw new Error(message)
}

export interface NetworkAddress {
  ip: string
  /** "home" is the Wi-Fi or cable network. "tailscale" reaches it from anywhere, through Tailscale. */
  kind: 'home' | 'tailscale'
  url: string
}

export interface NetworkState {
  allowed: boolean
  /** True when a phone can reach FrostByte right now. */
  listening: boolean
  pin_set: boolean
  /** True on the computer itself, the only place these can be changed. */
  local: boolean
  /** FrostByte runs as a server: devices on the network can always open it, and any of them may change this. */
  server?: boolean
  addresses: NetworkAddress[]
}

// --- What FrostByte keeps, and clearing it. Mirrors /api/data in server/frostbyte/app.py. ---

export type DataKind = 'downloads' | 'saved' | 'settings' | 'places' | 'phones' | 'log'

export interface DataReport {
  /** True on the computer itself, the only place phone access can be cleared. */
  local: boolean
  /** Finished and failed downloads on the list. */
  downloads: number
  /** Files in the record behind "Saved before". */
  saved: number
  /** True when the last setup or the theme differ from how FrostByte starts. */
  settings: boolean
  /** Save locations added beyond Downloads. */
  places: number
  /** True when phones are let in or a PIN is set. */
  phones: boolean
  /** FrostByte runs as a server, where devices are always let in and only the PIN can be cleared. */
  server?: boolean
  /** The log's size, in bytes. */
  log: number
}

export function getData(): Promise<DataReport> {
  return send<DataReport>('/api/data')
}

/** Forget what is listed. Saved files are never touched. */
export function clearData(items: DataKind[]): Promise<DataReport> {
  return send<DataReport>('/api/data/clear', jsonBody('POST', { items }))
}

export function getNetwork(): Promise<NetworkState> {
  return send<NetworkState>('/api/network')
}

/** Let phones in or keep them out, and set (a string) or remove (null) the PIN. */
export function changeNetwork(change: { allowed?: boolean; pin?: string | null }): Promise<NetworkState> {
  return send<NetworkState>('/api/network', jsonBody('PUT', change))
}

export const qrCodeFor = (ip: string) => `/api/network/qr?ip=${encodeURIComponent(ip)}`

// --- Windows Firewall, so phones can get through (only on the computer itself) ---

export interface FirewallState {
  /** False when FrostByte is not running on Windows: nothing to check or fix. */
  supported: boolean
  /** A Windows Firewall rule lets FrostByte in on private networks. */
  allowed: boolean
  /** A rule blocks FrostByte: what pressing Cancel in the Windows firewall window leaves behind. */
  blocked: boolean
  /** The check did not work, so nothing is known. */
  unknown: boolean
  /** The network the home address is on. */
  network: { name: string; adapter: string; public: boolean; wireless: boolean } | null
}

/** What happened after the Windows "Yes" window: done, or the person said No, or it did not work. */
export type FirewallOutcome = 'done' | 'declined' | 'failed'

export function getFirewall(): Promise<FirewallState> {
  return send<FirewallState>('/api/network/firewall')
}

/** Remove what blocks FrostByte and let it in on private networks. Windows asks "Yes" first. */
export function allowThroughFirewall(): Promise<{ outcome: FirewallOutcome; firewall: FirewallState }> {
  return send('/api/network/firewall/allow', jsonBody('POST', {}))
}

/** Tell Windows the home network is a private one. Windows asks "Yes" first. */
export function makeHomeNetwork(): Promise<{ outcome: FirewallOutcome; firewall: FirewallState }> {
  return send('/api/network/firewall/home', jsonBody('POST', {}))
}

/** Open the Windows page to fix it by hand. */
export function openWindowsPage(page: 'firewall' | 'rules' | 'network'): Promise<{ opened: boolean }> {
  return send('/api/network/firewall/open', jsonBody('POST', { page }))
}

// --- Watched channels and playlists. Mirrors server/frostbyte/watch.py. ---

export type EveryUnit = 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'years'

/** How often a watch checks: "every 6 hours". At the most often, every 15 minutes. */
export interface Every {
  count: number
  unit: EveryUnit
}

export type WatchMode = 'download' | 'tell'

/** Which new videos a watch keeps: titles with any of the words, and longer than some minutes. */
export interface WatchFilters {
  words: string[]
  longer_than: number | null
}

/** The choices from steps 1 to 4 that new videos are downloaded with. Names typed by hand are not kept. */
export interface WatchSetup {
  kind: 'video' | 'audio'
  quality: string
  container: string
  sound: SoundChoice
  extras: ExtrasPlan
  place: string | null
  layout: { split: boolean; folders: PieceName[][]; file: PieceName[]; separator: string }
  cleanups: { numbers: boolean; brackets: boolean; capitals: boolean; replacements: { find: string; replace: string }[] }
  /** "1080p", for the Quality piece. */
  quality_label: string
}

export interface NewWatch {
  url: string
  title: string
  channel: string | null
  thumbnail: string | null
  every: Every
  mode: WatchMode
  /** Every video listed now. They are never new. */
  known: string[]
  playlist_size: number
  setup: WatchSetup
  /** Told it is already watched, the person chose to watch it again. */
  again?: boolean
  filters?: WatchFilters | null
}

/** What a watch saves new videos as, and where: what Edit starts from. */
export interface WatchChoices {
  kind: 'video' | 'audio'
  quality: string
  container: string
  sound: SoundChoice
  /** The save location's id, or null if it was removed. */
  place: string | null
}

/** What Add on the Watching page found at a link. */
export interface WatchPreview {
  /** The link to watch: a YouTube channel's Videos tab rather than the channel's own address. */
  url: string
  title: string
  channel: string | null
  thumbnail: string | null
  /** A channel's tab, newest first: only what is posted above `latest` is new. */
  newest_first: boolean
  latest: { title: string; url: string } | null
  /** Watches of this link already. */
  same: Watch[]
}

/** Add on the Watching page. Extras and name clean-ups come from the setup saved last. */
export interface LinkWatch {
  url: string
  title: string
  every: Every
  /** The first check, in seconds since 1970, then every so often from it. */
  start: number | null
  mode: WatchMode
  kind: 'video' | 'audio'
  quality: string
  container: string
  sound: SoundChoice
  place: string
  /** Told it is already watched, the person chose to watch it again. */
  again: boolean
  filters: WatchFilters | null
}

/** What Edit can change. Left out, it stays as it is. */
export interface WatchChange {
  title?: string
  every?: Every
  /** A set time to check from, in seconds since 1970; 0 takes it away. */
  start?: number
  mode?: WatchMode
  paused?: boolean
  place?: string
  kind?: 'video' | 'audio'
  quality?: string
  container?: string
  sound?: SoundChoice
  /** No words and no length take them away. */
  filters?: WatchFilters
}

export interface Watch {
  id: string
  url: string
  title: string
  channel: string | null
  thumbnail: string | null
  every: Every
  /** A set time it checks from, in seconds since 1970, or null. */
  start: number | null
  mode: WatchMode
  paused: boolean
  /** Seconds since 1970, as the server's clock has them. */
  created: number
  last_checked: number | null
  next_check: number | null
  checking: boolean
  problem: Problem | null
  /** New videos found and not downloaded: kept for "Download them". */
  waiting: { url: string; title: string }[]
  /** How many were new at the last check that found any, and how many of them the filters left out. */
  last_new: { count: number; at: number; left_out?: number } | null
  filters: WatchFilters | null
  /** "Video · 1080p · MP4". */
  what: string
  /** The save location's name, or null if it was removed. */
  place: string | null
  choices: WatchChoices
}

export function listWatches(): Promise<{ watches: Watch[]; shortest_minutes: number }> {
  return send('/api/watches')
}

export function startWatching(watch: NewWatch): Promise<Watch> {
  return send<Watch>('/api/watches', jsonBody('POST', watch))
}

/** Add, first step: what the link is, its newest video, and any watch of it already. */
export function previewWatch(url: string): Promise<WatchPreview> {
  return send<WatchPreview>('/api/watches/preview', jsonBody('POST', { url }))
}

/** Add, second step: watch it from now on. Nothing already there is downloaded. */
export function watchFromLink(watch: LinkWatch): Promise<Watch> {
  return send<Watch>('/api/watches/link', jsonBody('POST', watch))
}

export function changeWatch(id: string, change: WatchChange): Promise<Watch> {
  return send<Watch>(`/api/watches/${encodeURIComponent(id)}`, jsonBody('PUT', change))
}

export function stopWatching(id: string): Promise<{ watches: Watch[] }> {
  return send(`/api/watches/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function checkWatch(id: string): Promise<Watch> {
  return send<Watch>(`/api/watches/${encodeURIComponent(id)}/check`, jsonBody('POST', {}))
}

export function downloadWaiting(id: string): Promise<Watch> {
  return send<Watch>(`/api/watches/${encodeURIComponent(id)}/download`, jsonBody('POST', {}))
}

export function dismissWaiting(id: string): Promise<Watch> {
  return send<Watch>(`/api/watches/${encodeURIComponent(id)}/dismiss`, jsonBody('POST', {}))
}
