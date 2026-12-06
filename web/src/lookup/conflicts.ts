// Files that are already there, and links saved before: what the person
// chose for each, and the plan that follows. FrostByte never skips or
// replaces a file by itself.

import type { DownloadPlan, FileCheck } from '../api.ts'

/**
 * What to do with one file.
 * - replace: overwrite the file that is there
 * - both: keep it, and save the new one under a free name ("Name (2)")
 * - skip: leave this one out
 * - again: download it again (a link saved before, with nothing in the way)
 */
export type FileChoice = 'replace' | 'both' | 'skip' | 'again'

export type FileChoices = Record<string, FileChoice>

/** A check's key: its place in the plan and its file, so a choice is dropped once the name changes. */
export const checkKey = (check: FileCheck): string => `${check.item}:${check.chapter ?? '-'}:${check.file}`

/** The choice in force: a file in the way has none until the person picks; a link saved before downloads again. */
export function choiceFor(check: FileCheck, choices: FileChoices): FileChoice | null {
  const chosen = choices[checkKey(check)]
  if (chosen === 'both' && !check.free_name) return null
  if (chosen === 'again' && check.there) return null
  if (chosen) return chosen
  return check.there ? null : 'again'
}

/** How many files in the way still need a choice. */
export function unresolved(checks: FileCheck[], choices: FileChoices): number {
  return checks.filter((check) => choiceFor(check, choices) === null).length
}

/** The plan with the choices applied: Replace flags, free names, and skipped files left out. */
export function applyChoices(plan: DownloadPlan, checks: FileCheck[], choices: FileChoices): DownloadPlan {
  if (checks.length === 0) return plan
  const items = plan.items.map((item) => ({ ...item, chapters: item.chapters.map((chapter) => ({ ...chapter })) }))
  const skipped = new Set<string>()
  for (const check of checks) {
    const choice = choiceFor(check, choices)
    const item = items[check.item]
    if (!item || choice === null || choice === 'again') continue
    const file = check.chapter === null ? item : item.chapters[check.chapter]
    if (!file) continue
    if (choice === 'replace') file.replace = true
    else if (choice === 'both' && check.free_name) file.name = check.free_name
    else if (choice === 'skip') skipped.add(`${check.item}:${check.chapter ?? '-'}`)
  }
  if (skipped.size === 0) return { ...plan, items }
  const kept = items
    .map((item, i) =>
      item.chapters.length > 0
        ? { ...item, chapters: item.chapters.filter((_, j) => !skipped.has(`${i}:${j}`)) }
        : item,
    )
    .filter((item, i) => (items[i].chapters.length > 0 ? item.chapters.length > 0 : !skipped.has(`${i}:-`)))
  return { ...plan, items: kept }
}

/** How many files the plan saves: one per video, or one per chapter. */
export function planFileCount(plan: DownloadPlan): number {
  return plan.items.reduce((sum, item) => sum + Math.max(1, item.chapters.length), 0)
}
