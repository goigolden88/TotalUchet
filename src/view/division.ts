/**
 * Деление приложений на отрезке — живые, пустые и спящие (Р-45); одно
 * на «Экран периода» и бота: порознь они называли бы разное.
 *
 * Делится по срезу и отрезку, а не по дню последней записи: загрузка
 * справочника — тоже правка, и заброшенное приложение выглядело бы свежим.
 * Внутри каждой группы — порядок человека. Ничего не считает (Я-15).
 */

import { ordered } from '../app/apps.ts'
import type { App } from '../app/model.ts'
import type { AppState } from '../reading/refresh.ts'
import type { Summary } from '../shared/core/summary.ts'
import { appBlock, hasLiveRow, type Block } from './block.ts'
import { findPeriod, type ScreenPeriod } from './periods.ts'
import { dayWithYear } from './values.ts'

/** Приложения, у которых отрезок есть, а показать нечего. */
export const EMPTY_TITLE = 'Без записей за этот отрезок'

/** Приложения, у чьего среза этого отрезка нет. */
export const ASLEEP_TITLE = 'Давно не открывали'

/** Приложения, у которых старого отрезка нет ни в одном срезе (Р-54): не известно, а не ноль. */
export const NO_SLICE_TITLE = 'Среза за этот отрезок нет'

/** Старого отрезка нет ни у одного приложения (Р-54). */
export const NO_SLICES = 'Не известно: ни один срез этого отрезка не сохранился.'

/** Среза за отрезок нет ни у одного приложения: не известно, а не ноль (Р-55, Р-63). */
export const NO_SLICE_ANYWHERE = 'Не известно: среза нет ни у кого.'

/** Живых нет ни одного, пустой есть, и не прочитанных нет. */
export const NOTHING_LIVE = 'За этот отрезок ни в одном приложении ничего нет.'

/**
 * Дни болезни — единственный ключ чужой модели, названный в коде (Р-47);
 * постоянный, записан в договоре семьи. Второй — только новым решением.
 */
const ILLNESS_KEY = 'illness.days'

/**
 * Приложение с его блоком; `since` — у спящего день расчёта среза, у остальных
 * пусто; `beside` — у живого дни болезни строкой соседа (Р-47), нет их — пусто.
 */
export type Placed = { app: App; block: Block; since: string; beside: string }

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
    const placed: Placed = { app, block: appBlock(summary, screen), since: '', beside: '' }
    if (placed.block.body.kind === 'missing') division.asleep.push({ ...placed, since: dayWithYear(summary.computedOn, screen.today) })
    else if (hasLiveRow(placed.block)) division.live.push(placed)
    else division.empty.push(placed)
  }
  return { ...division, live: withIllness(division.live, latest, screen) }
}

/**
 * Дни болезни — строкой у каждого живого приложения, кроме самого хозяина
 * (Р-47): «Дни болезни: 3 дня · за всю прошлую — 2 дня («Имя», по 22.12)».
 * Слова и числа — из готовой строки хозяина; хозяин — первый в порядке
 * человека, у кого в ней есть что показать, то есть он и сам живой. Ни причины,
 * ни пересчёта (Я-15); показать нечего — ни слова.
 */
function withIllness(live: readonly Placed[], latest: ReadonlyMap<string, Summary>, screen: ScreenPeriod): Placed[] {
  for (const { app, block } of live) {
    const row = block.body.kind === 'rows' && block.body.rows.find((each) => each.key === ILLNESS_KEY && each.state === 'live')
    const summary = latest.get(app.id)
    if (!row || !summary) continue
    const view = findPeriod(summary, screen)
    const upTo = view.found && view.upTo !== null ? `, по ${dayWithYear(view.upTo, screen.today)}` : ''
    const past = row.past === '' ? '' : ` · ${row.past}`
    const beside = `${row.label}: ${row.value.text}${past} («${app.name}»${upTo})`
    return live.map((each) => (each.app.id === app.id ? each : { ...each, beside }))
  }
  return [...live]
}

/**
 * Живых нет, а хоть один срез увиден (Я-21). По нему бот молчит звуком
 * (Р-48); одни спящие — тоже «да», а слова при этом другие — `nothingLiveText`.
 */
export function isNothingLive({ live, empty, asleep }: Division): boolean {
  return live.length === 0 && empty.length + asleep.length > 0
}

/**
 * Чьи срезы не прочитались — из тех, кого ещё не видели (Р-48); `null` — чей-то
 * ещё читается. «Срез не отдаёт» — дело приложения, не сбой. `fresh` без среза —
 * его ещё не читали; `noToken` — токен не вписан, и читать не будут.
 */
export function unreadApps(
  unseen: readonly App[],
  states: ReadonlyMap<string, Pick<AppState, 'status'>>,
  noToken: boolean,
): App[] | null {
  const unread: App[] = []
  for (const app of unseen) {
    const status = states.get(app.id)?.status
    if (status === undefined || (status === 'fresh' && !noToken)) return null
    if (status !== 'none') unread.push(app)
  }
  return unread
}

/** «Не прочитаны: Полка, Пруд.» — имена одной фразой: в «ничего нет» и в «не зовут» (Р-48, Р-63). */
export function unreadText(unread: readonly App[]): string {
  return `Не прочитаны: ${unread.map((app) => app.name).join(', ')}.`
}

/**
 * Слова, когда живых нет. «Ничего нет» — только если чей-то срез с этим
 * отрезком есть и он пустой; отрезка нет ни в одном — «не известно» (Р-63).
 * Не прочитанные названы (Р-48). Сказать нечего — пусто.
 */
export function nothingLiveText(division: Division, unread: readonly App[]): string {
  if (!isNothingLive(division)) return ''
  if (division.empty.length === 0) return unread.length === 0 ? NO_SLICE_ANYWHERE : `${NO_SLICE_ANYWHERE} ${unreadText(unread)}`
  if (unread.length === 0) return NOTHING_LIVE
  return `За этот отрезок ничего нет ни в одном прочитанном приложении. ${unreadText(unread)}`
}

/** «Полка», у спящего — «Полка — с 20.10». */
export function placedName({ app, since }: Placed): string {
  return since === '' ? app.name : `${app.name} — с ${since}`
}

/** Группа одной строкой: «Полка — с 20.10, Пруд — с 18.10». */
export function placedBrief(placed: readonly Placed[]): string {
  return placed.map(placedName).join(', ')
}
