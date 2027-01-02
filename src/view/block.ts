/**
 * Блок приложения на отрезке — одна сборка на «Экран периода» и Телеграм-бота
 * (Р-04, Я-33, Р-26).
 *
 * Свежесть, досчитан ли отрезок (Р-39) или «не известно», строки хозяина в его порядке —
 * каждая со значением словами и основанием; списки названий (Я-43, Р-31).
 * Ничего не считает (Я-15): раскладывает то, что отдал хозяин. Полоса строки
 * серии (Р-35) — длина в масштабе серии, не новое число: на экран не выводится.
 * У идущего отрезка рядом со значением — та же строка прошлого, как её отдал
 * хозяин (Р-45): два его числа, без разницы и процентов.
 */

import type { Grain, Metric, NameList, Summary, Value } from '../shared/core/summary.ts'
import { findPeriod, freshness, previousPeriod, type ScreenPeriod } from './periods.ts'
import { formatValue, type ValueText } from './values.ts'

/**
 * Что в строке (Р-45). `live` — есть что показать: число или деньги не ноль,
 * «выполнено», «не выполнено» или ноль, рядом с которым прошлое не ноль.
 * `open` — «не ясно»: не прячется, но живым приложение не делает.
 */
export type RowState = 'live' | 'open' | 'zero' | 'unknown'

/**
 * Строка хозяина: подпись, значение словами, основание и полоса — длина,
 * 1 — наибольшая в серии (Р-35); вне серии, ноль и «не известно» — `null`.
 * `past` — «за всю прошлую — 3» у идущего отрезка; сказать нечего — пусто.
 */
export type BlockRow = {
  key: string
  label: string
  value: ValueText
  past: string
  state: RowState
  basis: string
  bar: number | null
}

/** Слова у прошлого отрезка: «всю» — потому что идущий ещё не закончился (Р-45). */
const PAST_WORDS: Record<Grain, string> = { week: 'за всю прошлую', month: 'за весь прошлый' }

/** Сколько нулевых и неизвестных строк уже сворачивается; меньше — остаются на месте (Р-45). */
export const REST_FROM = 2

/** Сколько частей ключа хотя бы у строки серии (Р-35): `time.group.<ключ>` — да, `time.total` — нет. */
export const SERIES_KEY_PARTS = 3

export type BlockBody =
  /** Отрезка в срезе нет — одна строка словами. */
  | { kind: 'missing'; text: string }
  /** Отрезок «не известно» целиком — одна строка словами хозяина. */
  | { kind: 'unknown'; going: string; text: string }
  | { kind: 'rows'; going: string; rows: BlockRow[] }

/**
 * `lists` — списки названий на день расчёта (Р-31): от отрезка не зависят
 * и стоят на любом, даже когда отрезка в срезе нет. Нет раздела — пусто.
 */
export type Block = { freshness: string; body: BlockBody; lists: NameList[] }

/** Блок среза на отрезке экрана: строки и списки — в порядке хозяина, без сортировки. */
export function appBlock(summary: Summary, screen: ScreenPeriod): Block {
  return { freshness: freshness(summary, screen.today), body: blockBody(summary, screen), lists: summary.lists ?? [] }
}

function blockBody(summary: Summary, screen: ScreenPeriod): BlockBody {
  const view = findPeriod(summary, screen)
  if (!view.found) return { kind: 'missing', text: view.text }
  const { metrics } = view.period
  if ('unknown' in metrics) return { kind: 'unknown', going: view.going, text: formatValue(metrics).text }
  const scales = seriesScales(metrics)
  const past = pastValues(summary, screen)
  return {
    kind: 'rows',
    going: view.going,
    rows: metrics.map((metric) => {
      const before = past.get(metric.key)
      return {
        key: metric.key,
        label: metric.label,
        value: formatValue(metric.value),
        past: before ? `${PAST_WORDS[screen.grain]} — ${formatValue(before).text}` : '',
        state: rowState(metric.value, before),
        basis: metric.basis,
        bar: barOf(metric, scales),
      }
    }),
  }
}

/**
 * Числа и деньги прошлого отрезка из того же среза по ключу строки — только
 * у идущего (Р-45). Прошлого в срезе нет, он «не известно» или сам посчитан
 * не до конца — пусто; вердикт и «не известно» строки сюда не попадают.
 */
function pastValues(summary: Summary, screen: ScreenPeriod): Map<string, Value> {
  const values = new Map<string, Value>()
  const previous = previousPeriod(screen)
  if (!previous) return values
  const view = findPeriod(summary, previous)
  if (!view.found || view.going !== '' || 'unknown' in view.period.metrics) return values
  for (const { key, value } of view.period.metrics) if (measureOf(value)) values.set(key, value)
  return values
}

/** Состояние строки; `before` — та же строка прошлого отрезка, у «Линии» её нет. */
export function rowState(value: Value, before?: Value): RowState {
  if ('unknown' in value) return 'unknown'
  if ('verdict' in value) return value.verdict === 'open' ? 'open' : 'live'
  const isThere = (each: Value | undefined) => each !== undefined && (measureOf(each)?.amount ?? 0) !== 0
  return isThere(value) || isThere(before) ? 'live' : 'zero'
}

/** Есть ли в блоке что показать — по этому делятся приложения (`division.ts`). */
export function hasLiveRow({ body }: Block): boolean {
  return body.kind === 'rows' && body.rows.some((row) => row.state === 'live')
}

/** Строки живого блока: что видно сразу и что свёрнуто со счётом в заголовке. */
export type SplitRows = { shown: BlockRow[]; rest: { title: string; rows: BlockRow[] } | null }

/**
 * Нулевые и неизвестные строки живого блока — отдельно, в конце (Р-45); одна
 * остаётся на месте. Порядок хозяина внутри обеих частей прежний, полосы
 * посчитаны до деления. Вердикт не прячется никогда.
 */
export function splitRows(rows: readonly BlockRow[]): SplitRows {
  const isRest = (row: BlockRow) => row.state === 'zero' || row.state === 'unknown'
  const rest = rows.filter(isRest)
  if (rest.length < REST_FROM) return { shown: [...rows], rest: null }
  return { shown: rows.filter((row) => !isRest(row)), rest: { title: restTitle(rest), rows: rest } }
}

/** «Ещё нулевых: 3 · не известно: 2»; каких нет — о тех ни слова. */
function restTitle(rest: readonly BlockRow[]): string {
  const zeros = rest.filter((row) => row.state === 'zero').length
  const unknown = rest.length - zeros
  const parts = [zeros > 0 ? `нулевых: ${zeros}` : '', unknown > 0 ? `не известно: ${unknown}` : '']
  return `Ещё ${parts.filter(Boolean).join(' · ')}`
}

/** Полоса строки: значение, делённое на наибольшее в серии; ноль и «не известно» — без полосы. */
function barOf(metric: Metric, scales: ReadonlyMap<Metric, number>): number | null {
  const top = scales.get(metric)
  const measure = measureOf(metric.value)
  if (top === undefined || measure === null || measure.amount <= 0) return null
  return measure.amount / top
}

/**
 * Величина строки для серии и её единица (Р-35, Р-38): число — в своей
 * единице, деньги — в своей валюте; вердикт и «не известно» — не величина.
 * Единицы чисел и коды валют не пересекаются: `money:` впереди.
 */
export function measureOf(value: Value): { amount: number; unit: string } | null {
  if ('n' in value) return { amount: value.n, unit: value.unit }
  if ('money' in value) return { amount: value.money, unit: `money:${value.currency}` }
  return null
}

/**
 * Масштаб строк — наибольшее значение в серии каждой (Р-35); строки вне серий
 * в ответе нет. Серия — две строки с числом или деньгами и больше под одним
 * началом ключа, в одной единице: деньги одной валюты — одна единица (Р-38).
 *
 * Начало — первые `parts` частей ключа, сперва самое короткое (Р-43): точка
 * бывает и в названии группы, по последней точке их не отличить. Под началом
 * разные единицы, разные валюты или деньги вместе с числом — его строки
 * делятся началом на часть длиннее, и так до конца ключа. Строка, чей ключ —
 * само начало, в серию не входит. Ноль единицу имеет: итог машины без штрафов
 * не встаёт в серию со своими частями.
 *
 * Строки с порядком хозяина не связаны: могут стоять не подряд. Наибольшее
 * не больше нуля — полос нет.
 */
function seriesScales(metrics: readonly Metric[], parts = SERIES_KEY_PARTS - 1): Map<Metric, number> {
  const groups = new Map<string, { metric: Metric; amount: number; unit: string }[]>()
  for (const metric of metrics) {
    const key = metric.key.split('.')
    const measure = measureOf(metric.value)
    if (key.length <= parts || measure === null) continue
    const start = key.slice(0, parts).join('.')
    const group = groups.get(start) ?? []
    group.push({ metric, ...measure })
    groups.set(start, group)
  }
  const scales = new Map<Metric, number>()
  for (const group of groups.values()) {
    if (new Set(group.map((row) => row.unit)).size > 1) {
      const longer = seriesScales(group.map((row) => row.metric), parts + 1)
      for (const [metric, top] of longer) scales.set(metric, top)
      continue
    }
    const top = Math.max(...group.map((row) => row.amount))
    if (group.length > 1 && top > 0) for (const { metric } of group) scales.set(metric, top)
  }
  return scales
}
