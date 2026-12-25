/**
 * Кого и когда дочитывать из истории (Р-52, Р-56), без React. Что брать
 * и что не затирать, решает `history.ts`; здесь — проход на приложение, общий
 * у «Как было» и «Линии», и очередь «Линии» по всей семье, раз в день.
 */

import { ordered } from '../app/apps.ts'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { readHistory, type Asked, type HistoryOptions, type HistoryResult } from './history.ts'

type Source = Pick<App, 'id' | 'dataRepo'>
type Failed = Extract<HistoryResult, { kind: 'failed' }>

// ─── Одно приложение ───────────────────────────────────────────────────────

type Pass = {
  token: string
  day: DateStr
  asked: Asked
  ended: boolean
  failed: Failed | null
}

/** Проходы одного запуска: ключ — приложение и его репозиторий. */
export type Launch = {
  passes: Map<string, Pass>
  /** Начатые заходы: следующий ждёт прежнего, чтобы запросы не удвоились. */
  running: Map<string, Promise<HistoryResult>>
}

export const newLaunch = (): Launch => ({ passes: new Map(), running: new Map() })

/** Живёт, пока открыто приложение. */
const THIS_LAUNCH = newLaunch()

const keyOf = ({ id, dataRepo }: Source) => `${id} ${dataRepo}`

/**
 * Проход приложения. Другой токен — повод дочитать: прежняя причина о нём
 * не говорит, но спрошенное в силе. Новый день — всё заново: в истории могли
 * появиться версии, которых вчера не было.
 */
function passOf({ passes }: Launch, key: string, token: string, day: DateStr): Pass {
  const before = passes.get(key)
  if (before?.token === token && before.day === day) return before
  const pass: Pass = { token, day, asked: before?.day === day ? before.asked : new Map(), ended: false, failed: null }
  passes.set(key, pass)
  return pass
}

export type PassOptions = Omit<HistoryOptions, 'asked' | 'isGone'> & {
  isGone: () => boolean
  /** Начать заново, если прошлый раз кончился ошибкой; прочитанное не повторяется никогда. */
  retry?: boolean
  /** Подменяется в тестах. */
  launch?: Launch
}

/**
 * Дочитать приложение или вернуть итог, если за этот запуск и день оно уже
 * дочитано. Ушёл с экрана — новые запросы не начинаются; вернулся — чтение
 * продолжает с того же места, спрошенное второй раз не спрашивается.
 */
export async function readPass({ retry = false, launch = THIS_LAUNCH, ...options }: PassOptions): Promise<HistoryResult> {
  const { app, token, today, isGone } = options
  const key = keyOf(app)
  for (let going = launch.running.get(key); going; going = launch.running.get(key)) await going
  if (isGone()) return { kind: 'left' }

  const pass = passOf(launch, key, token, today)
  if (pass.ended && !(retry && pass.failed)) return pass.failed ?? { kind: 'done' }

  const reading = readHistory({ ...options, asked: pass.asked })
  launch.running.set(key, reading)
  const result = await reading
  launch.running.delete(key)
  if (result.kind !== 'left') {
    pass.ended = true
    pass.failed = result.kind === 'failed' ? result : null
  }
  return result
}

// ─── Вся семья ─────────────────────────────────────────────────────────────

/** Ключ в `settings` устройства. */
export const HISTORY_DAY_KEY = 'historyDay'

/** Последний полный проход: день и кого он застал — приложение с репозиторием. */
export type HistoryDay = { day: DateStr; apps: string[] }

/**
 * Кого сегодня ещё не дочитывали, в порядке «Семьи». Полный проход сегодня
 * был — остаются только добавленные после него и те, кому сменили репозиторий.
 */
export function leftToRead(apps: readonly App[], last: HistoryDay | undefined, today: DateStr): App[] {
  const known = new Set(last?.day === today ? last.apps : [])
  return ordered(apps).filter((app) => !known.has(keyOf(app)))
}

/** Кого не дочитали и почему — слова те же, что в «Как было». */
export type Missed = { name: string; text: string; failure: Failed['failure'] }

export type FamilyOptions = Omit<PassOptions, 'app' | 'retry'> & {
  apps: readonly App[]
  /** Дошло ли до приложения обычное чтение; нет — историю не спросить, а причина уже на экране. */
  isReached: (app: App) => boolean
  /** Приложение начато; возвращённое зовётся, когда с ним кончено. */
  onApp?: () => () => void
}

/**
 * Дочитать семью: приложения по одному. Ошибка одного остальных не трогает;
 * предел запросов GitHub — общий, на нём очередь кончается. День записывается,
 * только если дочитаны все. `null` — человек ушёл с экрана. Не кидает.
 */
export async function readFamilyHistory({ apps, isReached, onApp, ...options }: FamilyOptions): Promise<Missed[] | null> {
  const { today, isGone } = options
  // База не ответила — как будто сегодня ещё не дочитывали.
  const last = await db.settings.get<HistoryDay>(HISTORY_DAY_KEY).catch(() => undefined)
  const queue = leftToRead(apps, last, today)
  const missed: Missed[] = []
  let isFull = true

  for (const app of queue) {
    if (isGone()) return null
    if (!isReached(app)) {
      isFull = false
      continue
    }
    const onAppEnd = onApp?.()
    const result = await readPass({ ...options, app, retry: true })
    onAppEnd?.()
    if (result.kind === 'left') return null
    if (result.kind === 'done') continue
    isFull = false
    missed.push({ name: app.name, text: result.text, failure: result.failure })
    if (result.failure === 'limit') break
  }

  if (isFull && queue.length > 0) {
    // Не записалось — завтрашнее «раз в день» начнётся раньше, только и всего.
    await db.settings.set(HISTORY_DAY_KEY, { day: today, apps: apps.map(keyOf) } satisfies HistoryDay).catch(() => {})
  }
  return missed
}

/** «Дневники, Трапеза — нет связи; Полка — …»: одинаковая причина — один раз. */
export function missedText(missed: readonly Missed[]): string {
  const names = new Map<string, string[]>()
  for (const { name, text } of missed) names.set(text, [...(names.get(text) ?? []), name])
  return [...names].map(([text, all]) => `${all.join(', ')} — ${text}`).join('; ')
}
