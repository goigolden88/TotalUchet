/**
 * Блок приложения на отрезке — одна сборка на «Сводку» и Телеграм-бота
 * (Р-04, Я-33, Р-26).
 *
 * Свежесть, досчитан ли отрезок (Р-39) или «не известно», строки хозяина в его порядке —
 * каждая со значением словами и основанием; списки названий (Я-43, Р-31).
 * Ничего не считает (Я-15): раскладывает то, что отдал хозяин. Полоса строки
 * серии (Р-35) — длина в масштабе серии, не новое число: на экран не выводится.
 */

import type { Metric, NameList, Summary, Value } from '../shared/core/summary.ts'
import { findPeriod, freshness, type ScreenPeriod } from './periods.ts'
import { formatValue, type ValueText } from './values.ts'

/**
 * Строка хозяина: подпись, значение словами, основание и полоса — длина,
 * 1 — наибольшая в серии (Р-35); вне серии, ноль и «не известно» — `null`.
 */
export type BlockRow = { key: string; label: string; value: ValueText; basis: string; bar: number | null }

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
  return { freshness: freshness(summary), body: blockBody(summary, screen), lists: summary.lists ?? [] }
}

function blockBody(summary: Summary, screen: ScreenPeriod): BlockBody {
  const view = findPeriod(summary, screen)
  if (!view.found) return { kind: 'missing', text: view.text }
  const { metrics } = view.period
  if ('unknown' in metrics) return { kind: 'unknown', going: view.going, text: formatValue(metrics).text }
  const scales = seriesScales(metrics)
  return {
    kind: 'rows',
    going: view.going,
    rows: metrics.map((metric) => ({
      key: metric.key,
      label: metric.label,
      value: formatValue(metric.value),
      basis: metric.basis,
      bar: barOf(metric, scales),
    })),
  }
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
function measureOf(value: Value): { amount: number; unit: string } | null {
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
