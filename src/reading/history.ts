/**
 * Пропущенные недели «Как было» — из истории `summary.json` (Р-52), без React.
 *
 * Git хранит каждую версию файла. Чего нет в архиве за последние
 * `HISTORY_WEEKS` закончившихся недель, досчитывают прежние версии: по одной
 * на календарную неделю, последней. В ней — эта неделя и предыдущая.
 *
 * Только чтение и только `SUMMARY_PATH` ядра (Я-11, Я-16): список его версий
 * и сам файл на коммите. Клиент ядра истории не умеет, поэтому запросы свои,
 * а отказ — его же `GitHubError`: причины даёт общий `explain`. Токен приходит
 * параметром и никуда, кроме заголовка запроса, не попадает.
 */

import type { App, Seen } from '../app/model.ts'
import { addDays, toDateStr, weekStart, type DateStr } from '../shared/core/dates.ts'
import { GitHubError, parseRepo, REQUEST_LIMIT_MS } from '../shared/core/github.ts'
import { parseSummary, SUMMARY_PATH, type Summary } from '../shared/core/summary.ts'
import { explain, failureText, guard, type Failure } from './read.ts'
import { allSeen, rememberMissing } from './seen.ts'

const API = 'https://api.github.com'

/** Сколько последних закончившихся недель дочитывается. */
export const HISTORY_WEEKS = 26

/** Сколько запросов одного приложения идёт разом. */
const PARALLEL = 4

/**
 * Спрошенное за запуск: начало недели → срез её последней версии; `null` —
 * версии нет, она не разобралась или не новее архива. Второй раз не спрашивается.
 */
export type Asked = Map<DateStr, Promise<Summary | null>>

export type HistoryResult =
  | { kind: 'done' }
  /** Человек ушёл с экрана: что начато — дочитано, остальное — в следующий заход. */
  | { kind: 'left' }
  | { kind: 'failed'; failure: Failure; text: string }

export type HistoryOptions = {
  app: Pick<App, 'id' | 'dataRepo'>
  token: string
  today: DateStr
  asked: Asked
  /** Ушёл ли человек с экрана: да — новые запросы не начинаются. */
  isGone?: () => boolean
  /** Есть что дочитывать — перед первым запросом. */
  onStart?: () => void
  /** Подменяются в тестах. */
  fetch?: typeof globalThis.fetch
  now?: () => string
}

/**
 * Недостающие недели — их понедельники, свежие сверху: в архиве нет среза
 * с этой неделей, посчитанного после её конца. Идущей здесь нет.
 */
export function missingWeeks(seen: readonly Seen[], today: DateStr): DateStr[] {
  const finished = new Set(
    seen.flatMap(({ computedOn, summary }) => summary.periods.filter((one) => one.grain === 'week' && computedOn > one.to).map((one) => one.from)),
  )
  return Array.from({ length: HISTORY_WEEKS }, (_, index) => addDays(weekStart(today), -7 * (index + 1))).filter((week) => !finished.has(week))
}

/** Полночь дня по часам устройства — в форме, которую понимает GitHub. */
function isoAt(day: DateStr, shiftMs = 0): string {
  const midnight = new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)))
  return new Date(midnight.getTime() + shiftMs).toISOString().replace(/\.\d+Z$/, 'Z')
}

/** Base64 → текст. Через байты: один `atob` ломает кириллицу. */
function decode(value: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(value.replace(/\s/g, '')), (char) => char.charCodeAt(0)))
}

/** Срез из ответа с файлом; старая форма, не файл, не base64 — `null`. */
function sliceOf(file: unknown): { sha: string; summary: Summary } | null {
  const { content, encoding, sha } = (file ?? {}) as { content?: unknown; encoding?: unknown; sha?: unknown }
  if (typeof content !== 'string' || encoding !== 'base64' || typeof sha !== 'string') return null
  try {
    return { sha, summary: parseSummary(decode(content)) }
  } catch {
    return null
  }
}

/**
 * GitHub просит подождать, а не отказывает в правах, — правило клиента ядра (Р-59):
 * часовой лимит виден нулевым остатком, лимит на частоту — `Retry-After` или словами.
 */
async function limited(response: Response): Promise<boolean> {
  const { status, headers } = response
  if (status === 429) return true
  if (status !== 403) return false
  if (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after')) return true
  return /rate limit/i.test(await response.text().catch(() => ''))
}

/** Дочитать недостающие недели приложения в архив.Не кидает: что успело прочитаться — сохранено. */
export async function readHistory({
  app,
  token,
  today,
  asked,
  isGone = () => false,
  onStart,
  fetch = globalThis.fetch,
  now = () => new Date().toISOString(),
}: HistoryOptions): Promise<HistoryResult> {
  let base: string
  try {
    const { owner, name } = parseRepo(app.dataRepo)
    base = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
  } catch {
    return { kind: 'failed', failure: 'badRepo', text: failureText('badRepo', app.dataRepo) }
  }

  const net = guard(fetch)
  let isCut = false
  /** Почему новых запросов больше нет: первая ошибка или уход с экрана. */
  let stop: { error: unknown } | 'left' | null = null

  /** GET; `null` — такого нет: 404 у файла, 409 у репозитория без коммитов. */
  async function get(path: string, noneStatus: number): Promise<unknown> {
    if (!stop && isGone()) stop = 'left'
    if (stop) throw new Error('Чтение остановлено')
    const response = await net.fetch(`${base}${path}`, {
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(REQUEST_LIMIT_MS) : null,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        Authorization: `Bearer ${token}`,
      },
    })
    const { status } = response
    if (status === noneStatus) return null
    if (!response.ok) {
      const isLimited = await limited(response)
      throw new GitHubError(`GitHub ответил ${status}`, { status, badToken: status === 401 || (status === 403 && !isLimited), temporary: isLimited })
    }
    let body: string
    try {
      body = await response.text()
    } catch (error) {
      isCut = true
      throw error
    }
    try {
      return JSON.parse(body) as unknown
    } catch {
      throw new GitHubError('ответ GitHub не разобрался', { status })
    }
  }

  /** Срез последней версии недели — в архив. Начатое доводится до конца и после ухода с экрана. */
  async function readVersion(week: DateStr, seen: readonly Seen[]): Promise<Summary | null> {
    const sunday = addDays(week, 6)
    const days = seen.map((one) => one.computedOn).filter((day) => day >= week && day <= sunday)
    const newest = days.sort().at(-1)
    // Посчитан в последний день недели — новее в ней уже не будет.
    if (newest === sunday) return null

    const query = new URLSearchParams({ path: SUMMARY_PATH, since: isoAt(week), until: isoAt(addDays(week, 7), -1000), per_page: '1' })
    const list = (await get(`/commits?${query}`, 409)) as { sha?: unknown; commit?: { committer?: { date?: unknown } } }[] | null
    const latest = Array.isArray(list) ? list[0] : undefined
    if (typeof latest?.sha !== 'string') return null
    // Архив этой недели не старше версии — файл уже читали: второй раз не качается.
    const at = new Date(String(latest.commit?.committer?.date))
    if (newest !== undefined && !Number.isNaN(at.getTime()) && newest >= toDateStr(at)) return null

    const slice = sliceOf(await get(`/contents/${SUMMARY_PATH}?ref=${encodeURIComponent(latest.sha)}`, 404))
    if (!slice) return null
    await rememberMissing(app.id, slice.sha, slice.summary, now())
    return slice.summary
  }

  try {
    const seen = await allSeen(app.id)
    const weeks = missingWeeks(seen, today)
    if (weeks.length === 0) return { kind: 'done' }
    onStart?.()

    const version = (week: DateStr): Promise<Summary | null> => {
      const before = asked.get(week)
      if (before) return before
      const reading = readVersion(week, seen)
      asked.set(week, reading)
      // Не дочиталось — не спрошено.
      reading.catch(() => asked.delete(week))
      return reading
    }

    const worker = async () => {
      try {
        for (let week = weeks.shift(); week !== undefined; week = weeks.shift()) {
          // Досчитывает неделю версия следующей; нет её — остаётся версия самой недели.
          const next = await version(addDays(week, 7))
          if (!next?.periods.some((one) => one.grain === 'week' && one.from === week)) await version(week)
        }
      } catch (error) {
        stop ??= { error }
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
  } catch (error) {
    stop ??= { error }
  }

  const ended = stop as { error: unknown } | 'left' | null
  if (ended === null) return { kind: 'done' }
  if (ended === 'left') return { kind: 'left' }
  const result = explain(ended.error, app.dataRepo, net.offline() || isCut, true)
  return result.kind === 'failed' ? result : { kind: 'failed', failure: 'other', text: 'не прочитано' }
}
