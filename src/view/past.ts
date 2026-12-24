/**
 * «Как было» (Р-51): одна строка приложения по неделям или месяцам — ряд
 * чисел из архива увиденных срезов, какими их тогда отдал хозяин.
 *
 * Ничего не считает (Я-15): ни средних, ни сумм, ни сравнений — числа только
 * стоят друг под другом. Чего в архиве нет, названо, а не спрятано: дыра —
 * не ноль. Без React и без базы.
 */

import type { App, Seen } from '../app/model.ts'
import { addDays, addMonths, formatDate, formatPeriod, monthOf, monthPeriod, weekPeriod, type DateStr, type Period } from '../shared/core/dates.ts'
import type { Grain, Metric, PeriodSummary, Value } from '../shared/core/summary.ts'
import { earliest, latestFirst, latestWith } from './archive.ts'
import { measureOf } from './block.ts'
import { behindText, periodHref, type ScreenPeriod } from './periods.ts'
import { labelsFrom, rowChoices } from './rows.ts'
import { formatValue, type ValueText } from './values.ts'

/** Маршрут экрана: постоянный — на него ведёт «Сводка». */
export const PAST_PATH = '/past'

/** Сколько последних отрезков в ряду, вместе с идущим. */
export const PAST_LENGTH: Record<Grain, number> = { week: 13, month: 6 }

/** Переключатель экрана. */
export const GRAINS: readonly { id: Grain; label: string }[] = [
  { id: 'week', label: 'Недели' },
  { id: 'month', label: 'Месяцы' },
]

/** Строка есть в самом позднем срезе этого отрезка или нет — почему, не толкуется (Я-21). */
export const ROW_ABSENT = 'этой строки в срезе нет'

/** Среза с этим отрезком в архиве нет: один отрезок и несколько подряд. */
export const HOLE: Record<Grain, { one: string; many: string }> = {
  week: { one: 'не известно: среза за эту неделю нет', many: 'не известно: срезов за эти недели нет' },
  month: { one: 'не известно: среза за этот месяц нет', many: 'не известно: срезов за эти месяцы нет' },
}

/** Адрес ряда. Ключ — параметром, а не в пути: в нём бывают пробелы и косая черта. */
export function pastHref(app: string, grain: Grain, key: string): string {
  return `${PAST_PATH}?${new URLSearchParams({ app, grain, key })}`
}

/**
 * Ряд первой строки первого приложения, чей срез её отдал, — «Экрану периода»,
 * открытому не с ряда (Р-54); `null` — строк нет ни у кого.
 */
export function firstPastHref(apps: readonly App[], archive: ReadonlyMap<string, readonly Seen[]>, grain: Grain): string | null {
  for (const app of apps) {
    for (const { summary } of latestFirst(archive.get(app.id) ?? [])) {
      const row = rowChoices(summary)[0]
      if (row) return pastHref(app.id, grain, row.key)
    }
  }
  return null
}

/** Зерно из адреса; незнакомое или пустое — недели. */
export function grainFrom(value: string | null): Grain {
  return GRAINS.find((grain) => grain.id === value)?.id ?? 'week'
}

/**
 * Одна запись ряда: отрезок или несколько отрезков-дыр подряд. `note` — «идёт,
 * по», «посчитано только по», «данные только по»; досчитан — пусто. `bar` —
 * длина полосы, 1 — наибольшее в ряду; `null` — без полосы. `href` — «Экран
 * периода» этого отрезка (Р-54); у дыры из нескольких — `null`.
 */
export type PastRow = {
  from: DateStr
  href: string | null
  dates: string
  value: ValueText
  note: string
  basis: string
  bar: number | null
}

export type PastView = { label: string; rows: PastRow[] }

/**
 * Ряд строки `key` за последние отрезки, свежие сверху; `null` — такой строки
 * нет ни в одном срезе архива. `seen` — архив одного приложения. Кончается
 * на самом раннем отрезке архива: до него дыр не бывает — архива ещё не было.
 */
export function pastView(seen: readonly Seen[], key: string, grain: Grain, today: DateStr): PastView | null {
  const label = labelsFrom(seen).get(key)
  if (label === undefined) return null

  const sorted = latestFirst(seen)
  const start = earliest(seen, grain)
  const found = lastPeriods(grain, today)
    .filter((period) => start !== null && period.from >= start)
    .map((period) => ({ period, inSlice: inLatest(sorted, { grain, ...period, today }) }))

  const rows: PastRow[] = []
  const values: (Value | null)[] = []
  let hole: Period[] = []
  const closeHole = () => {
    if (hole.length === 0) return
    rows.push(holeRow(hole, grain))
    values.push(null)
    hole = []
  }
  for (const { period, inSlice } of found) {
    if (!inSlice) {
      hole.push(period)
      continue
    }
    closeHole()
    const said = inSlice.metrics
    const metric: Metric | undefined = 'unknown' in said ? undefined : said.find((each) => each.key === key)
    const value = 'unknown' in said ? said : (metric?.value ?? null)
    rows.push({
      from: period.from,
      href: periodHref(grain, period.from),
      dates: formatPeriod(period),
      value: value === null ? { text: ROW_ABSENT, muted: true } : formatValue(value),
      note: inSlice.note,
      basis: metric?.basis ?? '',
      bar: null,
    })
    values.push(value)
  }
  closeHole()

  const bars = barsOf(values)
  return { label, rows: rows.map((row, index) => ({ ...row, bar: bars[index] ?? null })) }
}

/** Последние отрезки зерна от идущего назад. */
function lastPeriods(grain: Grain, today: DateStr): Period[] {
  return Array.from({ length: PAST_LENGTH[grain] }, (_, back) =>
    grain === 'week' ? weekPeriod(addDays(today, -7 * back)) : monthPeriod(addMonths(monthOf(today), -back)),
  )
}

/**
 * Строки отрезка из самого позднего среза, где он есть, и досчитан ли он.
 * Коротко и у прошлой недели: совет открыть приложение даёт «Сводка».
 */
function inLatest(sorted: readonly Seen[], screen: ScreenPeriod): { metrics: PeriodSummary['metrics']; note: string } | null {
  const found = latestWith(sorted, screen)
  if (!found) return null
  const { seen, view } = found
  const isGoing = screen.today <= screen.to
  return { metrics: view.period.metrics, note: isGoing ? view.going || 'идёт' : behindText(seen.summary, view.period, screen.today) }
}

/** Дыра: отрезки идут от свежего к раннему. */
function holeRow(hole: readonly Period[], grain: Grain): PastRow {
  const newest = hole[0]
  const oldest = hole[hole.length - 1]
  if (!newest || !oldest) throw new Error('Дыра без отрезков')
  const isOne = hole.length === 1
  return {
    from: oldest.from,
    href: isOne ? periodHref(grain, oldest.from) : null,
    dates: isOne ? formatPeriod(newest) : `с ${formatDate(oldest.from)} по ${formatDate(newest.to)}`,
    value: { text: isOne ? HOLE[grain].one : HOLE[grain].many, muted: true },
    note: '',
    basis: '',
    bar: null,
  }
}

/**
 * Полосы — как на «Сводке» (Р-35): в масштабе наибольшего и только когда
 * чисел хотя бы два и все в одной единице или валюте. Ноль единицу имеет,
 * а полосы — нет (Р-49).
 */
function barsOf(values: readonly (Value | null)[]): (number | null)[] {
  const measures = values.map((value) => (value === null ? null : measureOf(value)))
  const numbers = measures.filter((measure) => measure !== null)
  const top = Math.max(0, ...numbers.map((measure) => measure.amount))
  const isSeries = numbers.length > 1 && new Set(numbers.map((measure) => measure.unit)).size === 1 && top > 0
  return measures.map((measure) => (isSeries && measure !== null && measure.amount > 0 ? measure.amount / top : null))
}
