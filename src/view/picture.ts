/**
 * Что показать за отрезок на «Экране периода» (Р-54). Какой срез взять, решает
 * `statesOn` — и для узлов «Линии» тоже (Р-55).
 *
 * Нынешний отрезок — по последним срезам, со словами состояния чтения. Старый
 * — у каждого приложения по самому позднему срезу архива, где он есть:
 * спокойно, без ошибок сегодняшнего чтения и без списков дня. Ничего не
 * считает (Я-15). Без React.
 */

import { ordered } from '../app/apps.ts'
import type { App, Seen } from '../app/model.ts'
import { stored, type AppState } from '../reading/refresh.ts'
import type { Summary } from '../shared/core/summary.ts'
import { latestFirst, latestWith } from './archive.ts'
import { divide, nothingLiveText, unreadApps, type Division } from './division.ts'
import { isOld, type ScreenPeriod } from './periods.ts'

export type Picture = {
  /** `now` — нынешний отрезок, `archive` — старый, `none` — его нет ни у кого. */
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

/**
 * Чьи срезы ни разу не прочитались — одно на «ничего нет» и «Зовут» (Р-48,
 * Р-63); `null` — чей-то первый срез ещё читается: выводов из его отсутствия нет.
 */
export function unreadNow(
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  { reading, noToken }: ReadingNow,
): App[] | null {
  const unseen = ordered(apps).filter((app) => !states.get(app.id)?.seen)
  return reading > 0 && unseen.length > 0 ? null : unreadApps(unseen, states, noToken)
}

/** Нынешний отрезок — по последним срезам. */
export function pictureNow(
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  screen: ScreenPeriod,
  now: ReadingNow,
): Picture {
  const division = divide(apps, latestOf(states), screen)
  const unread = unreadNow(apps, states, now)
  return { kind: 'now', states, division, nothingLive: unread ? nothingLiveText(division, unread) : '', noSlice: [] }
}

/**
 * Какой срез взять у каждого приложения на этом отрезке — одно место на «Экран
 * периода» и узлы «Линии» (Р-55): порознь они сказали бы разное. Нынешний отрезок
 * — те же `states`, старый — самый поздний срез архива, где он есть.
 * Ни одного среза ещё нет вовсе — тоже `states`: сказать об отрезке нечего,
 * а почему срезов нет, говорит состояние чтения.
 */
export function statesOn(
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  archive: Archive,
  screen: ScreenPeriod,
): ReadonlyMap<string, AppState> {
  const isAnySeen = apps.some((app) => states.get(app.id)?.seen || (archive.get(app.id)?.length ?? 0) > 0)
  if (!isOld(screen) || !isAnySeen) return states
  return new Map(apps.map((app) => [app.id, stored(sliceWith(archive.get(app.id) ?? [], screen))]))
}

/** Любой отрезок: нынешний — по последним срезам, старый — из архива. */
export function pictureOn(
  apps: readonly App[],
  states: ReadonlyMap<string, AppState>,
  archive: Archive,
  screen: ScreenPeriod,
  now: ReadingNow,
): Picture {
  const then = statesOn(apps, states, archive, screen)
  if (then === states) return pictureNow(apps, states, screen, now)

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
