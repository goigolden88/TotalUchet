/**
 * Список, с которым работает бот, насколько это знает устройство (Р-49):
 * последний скачанный здесь или день до первой смены. Настройка устройства:
 * ни в синхронизацию, ни в срез, ни в файл-копию не идёт. Правило «устарел
 * ли» — `bot/list.ts`.
 */

import { useEffect, useState } from 'react'
import { db } from '../app/core.ts'
import type { KnownList } from '../bot/list.ts'

/** Ключ в `settings` устройства. */
const KNOWN_LIST_KEY = 'botKnownList'

/**
 * Известный список и запись нового. `undefined` — ещё не прочитан, `null` —
 * здесь не скачивали и день не меняли. Не записалось — `remember` кидает,
 * на экране снова прежний.
 */
export function useKnownList(): { known: KnownList | null | undefined; remember: (list: KnownList) => Promise<void> } {
  const [known, setKnown] = useState<KnownList | null | undefined>(undefined)

  useEffect(() => {
    let alive = true
    db.settings.get<KnownList>(KNOWN_LIST_KEY).then(
      (value) => alive && setKnown(value ?? null),
      () => alive && setKnown(null),
    )
    return () => {
      alive = false
    }
  }, [])

  async function remember(list: KnownList): Promise<void> {
    const before = known
    setKnown(list)
    try {
      await db.settings.set(KNOWN_LIST_KEY, list)
    } catch (error) {
      setKnown(before)
      throw error
    }
  }

  return { known, remember }
}
