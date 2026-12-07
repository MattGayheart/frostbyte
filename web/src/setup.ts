// A setup: the choices FrostByte reopens with (steps 1 to 3 with the name
// clean-ups, whether step 2 writes the details inside the file, and the save
// location). Never the link, which videos are ticked, names or details typed by
// hand, or an exact format, which all belong to one download.

import type { SetupWire } from './api.ts'
import type { Choice } from './lookup/choice.ts'
import { DEFAULT_EXTRAS, type Extras } from './lookup/extras.ts'
import { DEFAULT_CLEANUPS, DEFAULT_LAYOUT, type Cleanups, type Layout } from './naming/naming.ts'

export interface Setup {
  choice: Omit<Choice, 'exact' | 'part'>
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
