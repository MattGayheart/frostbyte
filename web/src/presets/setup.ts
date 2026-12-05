// A setup: everything a preset holds (steps 1 to 3 with the name clean-ups,
// whether step 4 writes the details inside the file, and the save location).
// Never the link, which videos are ticked, names or details typed by hand, or
// an exact format, which all belong to one download.
//
// Presets match automatically: when every setting equals a saved preset, that
// preset is shown; change anything and it is Custom; change it back and the
// preset is selected again.

import type { Place, Preset, SetupWire } from '../api.ts'
import type { Choice } from '../lookup/choice.ts'
import { DEFAULT_EXTRAS, type Extras } from '../lookup/extras.ts'
import { DEFAULT_CLEANUPS, DEFAULT_LAYOUT, fileRow, layoutLabel, pieceLabels, type Cleanups, type Layout } from '../naming/naming.ts'

export interface Setup {
  choice: Omit<Choice, 'exact'>
  extras: Extras
  layout: Layout
  cleanups: Cleanups
  /** The save location's id. */
  place: string
}

export const DEFAULT_SETUP: Setup = {
  choice: { kind: 'video', quality: 'best', container: 'mp4', sound: 'mp3' },
  extras: DEFAULT_EXTRAS,
  layout: DEFAULT_LAYOUT,
  cleanups: DEFAULT_CLEANUPS,
  place: 'downloads',
}

export function fromWire(wire: SetupWire): Setup {
  return {
    choice: { kind: wire.kind, quality: wire.quality, container: wire.container, sound: wire.sound },
    extras: {
      details: wire.extras.details,
      cover: wire.extras.cover,
      subtitles: wire.extras.subtitles,
      subtitleLanguages: wire.extras.subtitle_languages,
      chapters: wire.extras.chapters,
      sponsors: wire.extras.sponsors,
      sponsorSegments: wire.extras.sponsor_segments,
    },
    layout: { split: wire.split, source: wire.source, folders: wire.folders, file: wire.file, separator: wire.separator },
    cleanups: wire.cleanups,
    place: wire.place,
  }
}

export function toWire(setup: Setup): SetupWire {
  const { choice, extras, layout, cleanups } = setup
  return {
    kind: choice.kind,
    quality: choice.quality as SetupWire['quality'],
    container: choice.container,
    sound: choice.sound,
    extras: {
      details: extras.details,
      cover: extras.cover,
      subtitles: extras.subtitles,
      subtitle_languages: extras.subtitleLanguages,
      chapters: extras.chapters,
      sponsors: extras.sponsors,
      sponsor_segments: extras.sponsorSegments,
    },
    split: layout.split,
    source: layout.source,
    folders: layout.folders,
    file: layout.file,
    separator: layout.separator,
    cleanups: {
      numbers: cleanups.numbers,
      brackets: cleanups.brackets,
      capitals: cleanups.capitals,
      replacements: cleanups.replacements.map((r) => ({ find: r.find, replace: r.replace })),
    },
    place: setup.place,
  }
}

/** One text per setup, so two setups are the same when their texts are. Lists of choices ignore order. */
function fingerprint(wire: SetupWire): string {
  const sorted = (list: string[] | null) => (list ? [...list].sort() : null)
  const canonical = {
    ...wire,
    extras: {
      ...wire.extras,
      subtitle_languages: sorted(wire.extras.subtitle_languages),
      sponsor_segments: sorted(wire.extras.sponsor_segments),
    },
  }
  return JSON.stringify(canonical, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  )
}

export function sameSetup(a: SetupWire, b: SetupWire): boolean {
  return fingerprint(a) === fingerprint(b)
}

/** The saved preset these settings are, or undefined for Custom. */
export function matchPreset(setup: Setup, presets: Preset[]): Preset | undefined {
  const mine = fingerprint(toWire(setup))
  return presets.find((preset) => fingerprint(preset.setup) === mine)
}

export const presetName = (preset: Preset): string => preset.name.trim() || 'Untitled preset'

/** "Audio · MP3 · Artist / Album / 01 - Song · saves to Music": what a preset contains, in one line. */
export function describeSetup(wire: SetupWire, places: Place[]): string {
  const audio = wire.kind === 'audio'
  const what = audio
    ? `Audio · ${wire.sound.toUpperCase()}`
    : `Video · ${wire.quality === 'best' ? 'Best' : `${wire.quality}p`} · ${wire.container.toUpperCase()}`
  const layout = { folders: wire.folders, file: fileRow({ ...DEFAULT_LAYOUT, file: wire.file, split: wire.split }), separator: wire.separator }
  const names = layoutLabel(layout, pieceLabels(wire.kind, wire.split)).replace(/\s+\/\s+/g, ' / ')
  const place = places.find((p) => p.id === wire.place)
  return [what, names, place ? `saves to ${place.name}` : null].filter(Boolean).join(' · ')
}

/** A preset's short description, or what it contains when it has none. */
export function presetDescription(preset: Preset, places: Place[]): string {
  return preset.description.trim() || describeSetup(preset.setup, places)
}
