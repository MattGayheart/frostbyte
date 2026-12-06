import { useCallback, useEffect, useState } from 'react'
import { checkFiles, type DownloadPlan, type FileCheck, type Room } from './api.ts'
import { applyChoices, checkKey, unresolved, type FileChoice, type FileChoices } from './lookup/conflicts.ts'

export interface FileChecks {
  /** The plan's files that are already there, or whose link was saved before. */
  checks: FileCheck[]
  choices: FileChoices
  choose: (check: FileCheck, choice: FileChoice) => void
  /** The same choice for every file in the way. */
  chooseAll: (choice: FileChoice) => void
  /** The plan to send: the choices applied. */
  plan: DownloadPlan | null
  /** How many files in the way still need a choice. */
  unresolved: number
  /** The plan changed and the computer has not answered for it yet. */
  checking: boolean
  /** Room on the save location's drive, from the last check. Null until one answered. */
  room: Room | null
  /**
   * Check now instead of waiting for typing to settle. Returns the plan to
   * send, or null when a file in the way needs a choice first (the box then shows it).
   */
  checkNow: () => Promise<DownloadPlan | null>
}

/** Wait for typing to settle: every change of name changes the plan. */
const SETTLE_MS = 300

/**
 * Asks the computer which of the plan's files are already there, whenever the
 * plan changes, and keeps what the person chose for each one. When the check
 * cannot be made, the download still goes ahead: FrostByte checks again just
 * before each download and never overwrites a file without Replace.
 */
export function useFileChecks(
  plan: DownloadPlan | null,
  /** True while the plan is not ready to check, such as while a playlist's videos are read. */
  wait: boolean,
  /** A new link starts afresh: no choice carries over to another link's files. */
  resetKey: string,
  /** Changes with every look-up, so looking the same link up again checks again, after a download saved it. */
  lookup: unknown,
): FileChecks {
  const [checked, setChecked] = useState<{ key: string; checks: FileCheck[]; room: Room | null } | null>(null)
  const [choices, setChoices] = useState<FileChoices>({})

  useEffect(() => {
    setChoices({})
    setChecked(null)
  }, [resetKey])
  const planKey = plan && plan.items.length > 0 ? JSON.stringify(plan) : ''

  useEffect(() => {
    if (!planKey || wait) return
    let current = true
    const timer = setTimeout(() => {
      checkFiles(JSON.parse(planKey) as DownloadPlan)
        .then((answer) => {
          if (current) setChecked({ key: planKey, checks: answer.files ?? [], room: answer.room ?? null })
        })
        .catch(() => {
          if (current) setChecked({ key: planKey, checks: [], room: null })
        })
    }, SETTLE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [planKey, wait, lookup])

  // Answers for an older plan stay on show until the new one arrives, so the
  // box does not flicker while a name is typed. They are never applied: a
  // picked or unpicked video moves the others' places in the plan.
  const checks = planKey && checked ? checked.checks : []
  const fresh = checked !== null && checked.key === planKey
  const checking = planKey !== '' && !wait && !fresh

  const choose = useCallback((check: FileCheck, choice: FileChoice) => {
    setChoices((old) => ({ ...old, [checkKey(check)]: choice }))
  }, [])

  const chooseAll = useCallback(
    (choice: FileChoice) => {
      setChoices((old) => {
        const next = { ...old }
        for (const check of checks) {
          if (!check.there) continue
          if (choice === 'both' && !check.free_name) continue
          next[checkKey(check)] = choice
        }
        return next
      })
    },
    [checks],
  )

  async function checkNow(): Promise<DownloadPlan | null> {
    if (!plan) return null
    let answers: FileCheck[] = []
    let room: Room | null = null
    try {
      const answer = await checkFiles(plan)
      answers = answer.files ?? []
      room = answer.room ?? null
    } catch {
      // FrostByte checks again before each download, and never overwrites without Replace.
    }
    setChecked({ key: planKey, checks: answers, room })
    return unresolved(answers, choices) > 0 ? null : applyChoices(plan, answers, choices)
  }

  return {
    checkNow,
    checks,
    choices,
    choose,
    chooseAll,
    plan: plan && fresh ? applyChoices(plan, checks, choices) : plan,
    unresolved: unresolved(checks, choices),
    checking,
    room: planKey && checked ? checked.room : null,
  }
}
