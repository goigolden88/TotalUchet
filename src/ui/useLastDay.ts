/**
 * По какой день бот собирает неделю (Р-44) — настройка устройства. Боту она
 * едет файлом `bot.json`; варианты и правило — `bot/schedule.ts`.
 */

import { useEffect, useState } from 'react'
import { db } from '../app/core.ts'
import { DEFAULT_LAST_DAY, isLastDay, type LastDay } from '../bot/schedule.ts'

/** Ключ в `settings` устройства. */
const LAST_DAY_KEY = 'botLastDay'

/**
 * Выбранный день и смена. `null` — ещё не прочитан: скачивать список рано.
 * Не записалось — `save` кидает, на экране снова прежний день.
 */
export function useLastDay(): { lastDay: LastDay | null; save: (day: LastDay) => Promise<void> } {
  const [lastDay, setLastDay] = useState<LastDay | null>(null)

  useEffect(() => {
    let alive = true
    db.settings.get(LAST_DAY_KEY).then(
      (value) => alive && setLastDay(isLastDay(value) ? value : DEFAULT_LAST_DAY),
      () => alive && setLastDay(DEFAULT_LAST_DAY),
    )
    return () => {
      alive = false
    }
  }, [])

  async function save(day: LastDay): Promise<void> {
    const before = lastDay
    setLastDay(day)
    try {
      await db.settings.set(LAST_DAY_KEY, day)
    } catch (error) {
      setLastDay(before)
      throw error
    }
  }

  return { lastDay, save }
}
