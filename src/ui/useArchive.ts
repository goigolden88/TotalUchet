/**
 * Архив увиденных срезов всех приложений (Р-08) — для «Экрана периода» (Р-54).
 * Только база устройства, без сети. Пополнился — перечитывается: чтение пишет
 * по событию на приложение, поэтому один раз после пачки, а не на каждое.
 */

import { useEffect, useState } from 'react'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import { allSeen } from '../reading/seen.ts'
import type { Archive } from '../view/picture.ts'

/** Сколько тишины после события ждать, прежде чем перечитать. */
const SETTLE_MS = 300

/** `null` — ещё читается. */
export function useArchive(apps: readonly App[] | null): Archive | null {
  const [archive, setArchive] = useState<Archive | null>(null)
  const key = apps?.map((app) => app.id).join('|')

  useEffect(() => {
    if (key === undefined) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const ids = key === '' ? [] : key.split('|')
    const load = () =>
      void Promise.all(ids.map(async (id) => [id, await allSeen(id)] as const)).then((found) => {
        if (alive) setArchive(new Map(found))
      })
    load()
    const stop = db.onChange((event) => {
      if (event.store !== 'seen') return
      clearTimeout(timer)
      timer = setTimeout(load, SETTLE_MS)
    })
    return () => {
      alive = false
      clearTimeout(timer)
      stop()
    }
  }, [key])

  return archive
}
