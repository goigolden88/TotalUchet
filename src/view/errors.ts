/**
 * «Ошибки приложений» на «Линии» (Р-58) — без React и без базы.
 *
 * Что считать одной ошибкой, какую ещё показывать и скрыта ли она, решает ядро
 * (`core/errors.ts`, Я-65); здесь — порядок, слова и текст для задачи.
 */

import { ordered } from '../app/apps.ts'
import type { App } from '../app/model.ts'
import type { AppErrors } from '../reading/read.ts'
import { plural, toDateStr, type DateStr } from '../shared/core/dates.ts'
import { gatherErrors, isHidden, type FamilyError } from '../shared/core/errors.ts'
import { parseRepo } from '../shared/core/github.ts'
import { dayWithYear, formatNumber, shortDateTime } from './values.ts'

export const ERRORS_TITLE = 'Ошибки приложений'

/**
 * Отметки «Скрыть» — по id приложения: в самой отметке его нет, и плоский список
 * не почистить, не стерев чужое (Я-65).
 */
export type HiddenErrors = Readonly<Record<string, readonly string[]>>

/** Прочитанное по id приложения — из состояний чтения. */
type Read = ReadonlyMap<string, { errors?: AppErrors }>

export type ErrorItem = {
  /** Ключ строки. */
  kind: string
  message: string
  /** Мелкая строка: экран, сколько раз, когда, сборка, устройства. */
  facts: string
  /** На новой сборке не повторялась. */
  quiet: boolean
  marks: readonly string[]
  /** Текст для задачи: его увидят все. */
  copy: string
}

export type ErrorGroup = { app: App; items: ErrorItem[] }

/** Ошибки по приложениям в порядке «Семьи», без скрытых; показывать нечего — приложения здесь нет. */
export function errorGroups(apps: readonly App[], read: Read, hidden: HiddenErrors, now: number): ErrorGroup[] {
  const today = toDateStr(new Date(now))
  return ordered(apps).flatMap((app) => {
    const seen = new Set(hidden[app.id])
    const items = gatherErrors(ownFiles(app, read), now)
      .filter((error) => !isHidden(error, seen))
      .map((error) => itemOf(app, error, today))
    return items.length > 0 ? [{ app, items }] : []
  })
}

/** Файлы ошибок приложения. Репозиторий в «Семье» сменили, а новый не прочитан — прежние уже не его. */
function ownFiles(app: App, read: Read): AppErrors['files'] {
  const errors = read.get(app.id)?.errors
  return errors?.dataRepo === app.dataRepo ? errors.files : []
}

/** Итог у заголовка — сколько разных: «Злотые · 3, Авто · 1». */
export function errorsBrief(groups: readonly ErrorGroup[]): string {
  return groups.map(({ app, items }) => `${app.name} · ${formatNumber(items.length)}`).join(', ')
}

function itemOf(app: App, error: FamilyError, today: DateStr): ErrorItem {
  const { kind, message, where, count, quiet, marks } = error
  const times = `${formatNumber(count)} ${plural(count, ['раз', 'раза', 'раз'])}`
  const days = daysText(error, today)
  const built = error.built && shortDateTime(error.built, today)
  const devices = error.devices.join('; ')
  const facts = [where, count > 1 && times, days, built && `сборка ${built}`, devices]
  const lines: [string, string][] = [
    ['Приложение', app.name],
    ['Ошибка', message],
    ['Экран', where],
    ['Сколько раз', [formatNumber(count), days].filter(Boolean).join(', ')],
    ['Сборка', built],
    ['Устройства', devices],
  ]
  const copy = lines.flatMap(([label, text]) => (text ? [`${label}: ${withoutRepo(text, app.dataRepo)}`] : [])).join('\n')
  return { kind, message, facts: facts.filter(Boolean).join(' · '), quiet, marks, copy }
}

/** «с 23.12 по 24.12», один день — «23.12»; непонятное время — без него. */
function daysText({ first, last }: Pick<FamilyError, 'first' | 'last'>, today: DateStr): string {
  const [from, to] = [shortDay(first, today), shortDay(last, today)]
  return from && to && from !== to ? `с ${from} по ${to}` : to || from
}

/** ISO-время → «23.12» по часам устройства, у другого года — с годом. */
function shortDay(iso: string, today: DateStr): string {
  return Number.isNaN(Date.parse(iso)) ? '' : dayWithYear(toDateStr(new Date(iso)), today)
}

/**
 * Без имени репозитория данных — «владелец/имя» и имени отдельно (Я-65): ядро
 * узнаёт его только по виду, а здесь оно известно. Регистр GitHub не различает.
 */
function withoutRepo(text: string, dataRepo: string): string {
  let repo: { owner: string; name: string }
  try {
    repo = parseRepo(dataRepo)
  } catch {
    return text
  }
  return [`${repo.owner}/${repo.name}`, repo.name].reduce((rest, secret) => rest.replace(literal(secret), '…'), text)
}

function literal(text: string): RegExp {
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
}

// ─── Отметки «Скрыть» ──────────────────────────────────────────────────────

/** Отметки из настроек; кривое — как пустое. */
export function parseHidden(value: unknown): HiddenErrors {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(([, marks]) => Array.isArray(marks) && marks.every((mark) => typeof mark === 'string')),
  )
}

/** Скрыть то, что человек видит сейчас: повторится — отметка другая, и ошибка вернётся. */
export function withHidden(hidden: HiddenErrors, app: string, items: readonly Pick<ErrorItem, 'marks'>[]): HiddenErrors {
  return { ...hidden, [app]: [...new Set([...(hidden[app] ?? []), ...items.flatMap(({ marks }) => marks)])] }
}

/**
 * Без отметок, которых в файлах больше нет. Только у приложений, прочитанных
 * целиком: у остальных они ещё могут быть нужны. Менять нечего — тот же объект.
 */
export function cleanHidden(hidden: HiddenErrors, apps: readonly App[], read: Read, now: number): HiddenErrors {
  const next: Record<string, readonly string[]> = { ...hidden }
  let isChanged = false
  for (const app of apps) {
    const marks = hidden[app.id]
    const errors = read.get(app.id)?.errors
    if (!marks || !errors || errors.dataRepo !== app.dataRepo || errors.missed.length > 0) continue
    const known = new Set(gatherErrors(errors.files, now).flatMap((error) => error.marks))
    const kept = marks.filter((mark) => known.has(mark))
    if (kept.length === marks.length && kept.length > 0) continue
    isChanged = true
    if (kept.length > 0) next[app.id] = kept
    else delete next[app.id]
  }
  return isChanged ? next : hidden
}
