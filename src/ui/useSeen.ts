/**
 * Архив увиденных срезов одного приложения (Р-08) — для «Как было» (Р-51).
 * Только база устройства, без сети. Привезла новое синхронизация — видно
 * сразу: перечитывается по событию базы.
 */

import { useEffect, useState } from 'react'
import { db } from '../app/core.ts'
import type { Seen } from '../app/model.ts'
import { allSeen } from '../reading/seen.ts'

/** `null` — ещё читается. */
export function useSeen(app: string): Seen[] | null {
  const [seen, setSeen] = useState<Seen[] | null>(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      void allSeen(app).then((all) => {
        if (alive) setSeen(all)
      })
    setSeen(null)
    load()
    const stop = db.onChange((event) => {
      if (event.store === 'seen') load()
    })
    return () => {
      alive = false
      stop()
    }
  }, [app])

  return seen
}
