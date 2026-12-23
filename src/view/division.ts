/**
 * Деление приложений на отрезке — живые, пустые и спящие (Р-45); одно
 * на «Сводку» и бота: порознь они называли бы разное.
 *
 * Делится по срезу и отрезку, а не по дню последней записи: загрузка
 * справочника — тоже правка, и заброшенное приложение выглядело бы свежим.
 * Внутри каждой группы — порядок человека. Ничего не считает (Я-15).
 */

import { ordered } from '../app/apps.ts'
import type { App } from '../app/model.ts'
import type { DateStr } from '../shared/core/dates.ts'
import type { Summary } from '../shared/core/summary.ts'
import { appBlock, hasLiveRow, type Block } from './block.ts'
import type { ScreenPeriod } from './periods.ts'
import { shortDate } from './values.ts'

/** Приложения, у которых отрезок есть, а показать нечего. */
export const EMPTY_TITLE = 'Без записей за этот отрезок'

/** Приложения, у чьего среза этого отрезка нет. */
export const ASLEEP_TITLE = 'Давно не открывали'

/** Живых нет ни одного. */
export const NOTHING_LIVE = 'За этот отрезок ни в одном приложении ничего нет.'

/** Приложение с его блоком; `since` — у спящего день расчёта среза, у остальных пусто. */
export type Placed = { app: App; block: Block; since: string }

export type Division = {
  /** Отрезок есть, и в нём есть что показать. */
  live: Placed[]
  /** Отрезок есть, но там одни нули, «не известно» и «не ясно». */
  empty: Placed[]
  /** Отрезка в срезе нет. */
  asleep: Placed[]
  /** Среза ещё не видели: что с ним, говорит состояние чтения. */
  unseen: App[]
}

/** Разделить приложения на отрезке экрана: `latest` — последний увиденный срез по id приложения. */
export function divide(apps: readonly App[], latest: ReadonlyMap<string, Summary>, screen: ScreenPeriod): Division {
  const division: Division = { live: [], empty: [], asleep: [], unseen: [] }
  for (const app of ordered(apps)) {
    const summary = latest.get(app.id)
    if (!summary) {
      division.unseen.push(app)
      continue
    }
    const block = appBlock(summary, screen)
    if (block.body.kind === 'missing') division.asleep.push({ app, block, since: dayWithYear(summary.computedOn, screen.today) })
    else if (hasLiveRow(block)) division.live.push({ app, block, since: '' })
    else division.empty.push({ app, block, since: '' })
  }
  return division
}

/** Сказать «ничего нет» есть из чего: живых нет, а хоть один срез увиден (Я-21). */
export function isNothingLive({ live, empty, asleep }: Division): boolean {
  return live.length === 0 && empty.length + asleep.length > 0
}

/** «Полка», у спящего — «Полка — с 20.10». */
export function placedName({ app, since }: Placed): string {
  return since === '' ? app.name : `${app.name} — с ${since}`
}

/** Группа одной строкой: «Полка — с 20.10, Пруд — с 18.10». */
export function placedBrief(placed: readonly Placed[]): string {
  return placed.map(placedName).join(', ')
}

/** «20.10», а день другого года — «20.10.2025». */
function dayWithYear(day: DateStr, today: DateStr): string {
  const year = day.slice(0, 4)
  return year === today.slice(0, 4) ? shortDate(day) : `${shortDate(day)}.${year}`
}
