/**
 * Пора ли перечитать срезы, когда человек вернулся в приложение (Р-40).
 *
 * Установленное приложение неделями не перезапускается: «вернулся» и «открыл»
 * для человека — одно и то же. Здесь только правило, без React и без часов:
 * когда спросить, решает экран (`ui/reading.tsx`).
 */

import { toDateStr } from '../shared/core/dates.ts'
import type { AppState } from './refresh.ts'

/**
 * Через сколько минут возвращение снова читает. Час, а не минута: каждое
 * чтение обновляет `readAt` в архиве (Р-11), и синхронизация отправляет файл.
 */
export const REREAD_AFTER_MIN = 60

const MS_PER_MINUTE = 60_000

/** Последний проход чтения; его ещё не было — `null`. */
export type LastRead = {
  /** Когда начат, мс: дочитанный после полуночи читал ещё вчерашнее. */
  at: number
  /** Ещё идёт. */
  running: boolean
  /** Никого не дочитались из-за связи (`isCutOff`). */
  cutOff: boolean
}

/** До среза дошли: прочитан, его нет или он кривой — связь была. */
const REACHED: ReadonlySet<AppState['status'] | undefined> = new Set(['fresh', 'none', 'broken'])

/** Дошло ли чтение до репозитория приложения; ещё не читали — нет. */
export function isReached(status: AppState['status'] | undefined): boolean {
  return REACHED.has(status)
}

/** Проход, в котором никого не дочитались, и дело — в связи. */
export function isCutOff(statuses: readonly AppState['status'][]): boolean {
  return statuses.includes('offline') && !statuses.some(isReached)
}

/** Сменился ли день с последнего прохода. Идёт чтение или ещё не читали — нет. */
export function isNewDay(last: LastRead | null, now: number): boolean {
  if (!last || last.running) return false
  return toDateStr(new Date(last.at)) !== toDateStr(new Date(now))
}

/**
 * Пора ли перечитать при возвращении: сменился день, прошёл час или прошлый
 * проход никого не дочитался из-за связи. Чтение идёт — второе не нужно;
 * ещё не читали — первое чтение за открытием экрана.
 */
export function isDue(last: LastRead | null, now: number): boolean {
  if (!last || last.running) return false
  return last.cutOff || isNewDay(last, now) || now - last.at >= REREAD_AFTER_MIN * MS_PER_MINUTE
}
