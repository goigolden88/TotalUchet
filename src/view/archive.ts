/**
 * Отрезок в архиве увиденных срезов — одно правило на «Как было» (Р-51)
 * и «Экран периода» (Р-54): число берётся из самого позднего среза, где
 * отрезок есть. Без React и без базы.
 */

import type { Seen } from '../app/model.ts'
import type { DateStr } from '../shared/core/dates.ts'
import type { Grain } from '../shared/core/summary.ts'
import { findPeriod, type PeriodView, type ScreenPeriod } from './periods.ts'

/** Срезы одного приложения, поздние сверху; порядок архива не обещан. */
export function latestFirst(seen: readonly Seen[]): Seen[] {
  return [...seen].sort((a, b) => b.computedOn.localeCompare(a.computedOn))
}

/** Начало самого раннего отрезка этого зерна в архиве — его край; архив пуст — `null`. */
export function earliest(seen: readonly Seen[], grain: Grain): DateStr | null {
  const starts = seen.flatMap((one) => one.summary.periods.filter((period) => period.grain === grain).map((period) => period.from))
  return starts.sort()[0] ?? null
}

/**
 * Самый поздний срез с этим отрезком — тем же поиском по концам, что
 * у нынешнего отрезка (Р-04); `null` — нет ни в одном. `sorted` — из `latestFirst`.
 */
export function latestWith(sorted: readonly Seen[], screen: ScreenPeriod): { seen: Seen; view: Extract<PeriodView, { found: true }> } | null {
  for (const seen of sorted) {
    const view = findPeriod(seen.summary, screen)
    if (view.found) return { seen, view }
  }
  return null
}
