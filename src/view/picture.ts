/**
 * Что показать за отрезок — одна сборка на «Сводку» и «Экран периода» (Р-54).
 *
 * Нынешний отрезок — по последним срезам, со словами состояния чтения. Старый
 * — у каждого приложения по самому позднему срезу архива, где он есть:
 * спокойно, без ошибок сегодняшнего чтения и без списков дня. Ничего не
 * считает (Я-15). Без React.
 */

import type { App, Seen } from '../app/model.ts'
import { stored, type AppState } from '../reading/refresh.ts'
import type { Summary } from '../shared/core/summary.ts'
import { latestFirst, latestWith } from './archive.ts'
import { divide, nothingLiveText, unreadApps, type Division } from './division.ts'
import { isOld, type ScreenPeriod } from './periods.ts'

/** Приложения, у которых старого отрезка нет ни в одном срезе: не известно, а не ноль. */
export const NO_SLICE_TITLE = 'Среза за этот отрезок нет'

/** Старого отрезка нет ни у одного приложения. */
export const NO_SLICES = 'Не известно: ни один срез этого отрезка не сохранился.'

export type Picture = {
  /** `now` — как на «Сводке», `archive` — старый отрезок, `none` — его нет ни у кого. */
  kind: 'now' | 'archive' | 'none'
  states: ReadonlyMap<string, AppState>
  division: Division
  /** Слова «ничего нет»; сказать нечего — пусто. */
  nothingLive: string
  /** Приложения без среза за старый отрезок, в порядке человека. */
  noSlice: App[]
}

/** Идёт ли чтение и вписан ли токен — от этого зависят слова о не прочитанных (Р-48). */
export type ReadingNow = { reading: number; noToken: boolean }

/** Архив приложений: id → срезы, порядок не обещан. */
export type Archive = ReadonlyMap<string, readonly Seen[]>

/** Последние увиденные срезы: id приложения → срез. */
export function latestOf(states: ReadonlyMap<string, AppState>): Map<string, Summary> {
  const latest = new Map<string, Summary>()
  for (const [app, { seen }] of states) if (seen) latest.set(app, seen.summary)
  return latest
}

/** «Сводка» за нынешний отрезок. */
export function pictureNow(
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  screen: ScreenPeriod,
  { reading, noToken }: ReadingNow,
): Picture {
  const division = divide(apps, latestOf(states), screen)
  // Чей-то первый срез ещё читается — «ничего нет» сказать рано.
  const unread = reading > 0 && division.unseen.length > 0 ? null : unreadApps(division.unseen, states, noToken)
  return { kind: 'now', states, division, nothingLive: unread ? nothingLiveText(division, unread) : '', noSlice: [] }
}

/**
 * Любой отрезок: нынешний — тем же расчётом, что «Сводка», старый — из архива.
 * Ни одного среза ещё нет вовсе — тоже как на «Сводке»: сказать об отрезке
 * нечего, а почему срезов нет, говорит состояние чтения.
 */
export function pictureOn(
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  archive: Archive,
  screen: ScreenPeriod,
  now: ReadingNow,
): Picture {
  const isAnySeen = apps.some((app) => states.get(app.id)?.seen || (archive.get(app.id)?.length ?? 0) > 0)
  if (!isOld(screen) || !isAnySeen) return pictureNow(apps, states, screen, now)

  const then = new Map(apps.map((app) => [app.id, stored(sliceWith(archive.get(app.id) ?? [], screen))]))
  const { unseen: noSlice, ...division } = divide(apps, latestOf(then), screen)
  const isKnown = division.live.length + division.empty.length > 0
  return {
    kind: isKnown ? 'archive' : 'none',
    states: then,
    division: { ...division, unseen: [] },
    nothingLive: nothingLiveText({ ...division, unseen: [] }, []),
    noSlice,
  }
}

/**
 * Самый поздний срез с этим отрезком. Списки названий — состояние на день
 * среза, а не итог отрезка: остаются, только если это последний срез приложения.
 */
function sliceWith(seen: readonly Seen[], screen: ScreenPeriod): Seen | undefined {
  const sorted = latestFirst(seen)
  const found = latestWith(sorted, screen)?.seen
  if (!found || found === sorted[0]) return found
  const { lists: _lists, ...summary } = found.summary
  return { ...found, summary }
}
