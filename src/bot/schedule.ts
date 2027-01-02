/**
 * Что бот шлёт сегодня (Р-44): по какой день собрана неделя — выбор человека
 * в «Настройках», он едет в `bot.json`; workflow запускается каждый день,
 * а слать ли — решается здесь.
 *
 * Своего отрезка у бота нет: срез знает только недели с понедельника
 * и календарные месяцы. Выбирается не начало недели, а день, по который она
 * собрана: воскресенье — вся прошлая неделя, раньше — идущая, на её словах.
 *
 * Отсюда же «Настройки» берут варианты и подсказку: одно правило на экран и бота.
 */

import { addDays, daysBetween, weekStart, type DateStr } from '../shared/core/dates.ts'
import { dayWithYear } from '../view/values.ts'
import type { BotList, ParsedList } from './list.ts'
import type { BotChoice } from './message.ts'

/**
 * По какой день собирать неделю. `day` — его место в неделе с понедельника,
 * `through` — «по какой», `comes` — «в какой день придёт». Раньше четверга
 * не предлагается: в такой сводке меньше половины недели.
 */
export const LAST_DAYS = [
  { id: 'thursday', label: 'четверг', day: 3, through: 'четверг', comes: 'пятницу' },
  { id: 'friday', label: 'пятница', day: 4, through: 'пятницу', comes: 'субботу' },
  { id: 'saturday', label: 'суббота', day: 5, through: 'субботу', comes: 'воскресенье' },
  { id: 'sunday', label: 'воскресенье', day: 6, through: 'воскресенье', comes: 'понедельник' },
] as const

export type LastDay = (typeof LAST_DAYS)[number]['id']

/** По умолчанию — воскресенье: неделя целиком, как было до выбора (Р-24). */
export const DEFAULT_LAST_DAY: LastDay = 'sunday'

export function isLastDay(value: unknown): value is LastDay {
  return LAST_DAYS.some((item) => item.id === value)
}

function infoOf(lastDay: LastDay): (typeof LAST_DAYS)[number] {
  return LAST_DAYS.find((item) => item.id === lastDay) ?? LAST_DAYS[3]
}

/** Место дня в неделе: понедельник — 0, воскресенье — 6. */
function placeInWeek(day: DateStr): number {
  return daysBetween(weekStart(day), day)
}

/** 1-е число — утро сводки прошлого месяца. */
function isFirstDay(day: DateStr): boolean {
  return day.endsWith('-01')
}

/** Отрезки, чьё утро — сегодня: неделя — на следующий день после выбранного, месяц — 1-го числа. Сначала неделя. */
export function dueToday(lastDay: LastDay, today: DateStr): BotChoice[] {
  const due: BotChoice[] = []
  if (placeInWeek(addDays(today, -1)) === infoOf(lastDay).day) due.push(lastDay === 'sunday' ? 'lastWeek' : 'thisWeek')
  if (isFirstDay(today)) due.push('lastMonth')
  return due
}

/** Лог дня без сводки. */
export const QUIET = 'сегодня сводки по расписанию нет'

export type Today =
  | { kind: 'send'; list: BotList; choices: BotChoice[] }
  /** Список не читается, и сегодня об этом сказать. */
  | { kind: 'problem'; problem: string }
  /** Тишина; `log` — строка лога. */
  | { kind: 'quiet'; log: string }

/**
 * Что делать при ежедневном запуске. Список не читается — выбранного дня не
 * узнать: говорим по понедельникам и 1-го числа, когда ждут сводку месяца
 * (Р-49), а не каждое утро.
 */
export function planToday(parsed: ParsedList, today: DateStr): Today {
  if (!parsed.ok) {
    if (placeInWeek(today) === 0 || isFirstDay(today)) return { kind: 'problem', problem: parsed.problem }
    return { kind: 'quiet', log: `${QUIET}; список приложений не читается: ${parsed.brief ?? parsed.problem}` }
  }
  const choices = dueToday(parsed.list.lastDay, today)
  return choices.length > 0 ? { kind: 'send', list: parsed.list, choices } : { kind: 'quiet', log: QUIET }
}

/** Отрезки ручного запуска и прежних workflow. */
const PERIODS: readonly BotChoice[] = ['lastWeek', 'thisWeek', 'lastMonth']

/** `BOT_PERIOD`: отрезок — слать сразу его, `auto` — решать по дню. */
export type BotPeriod = BotChoice | 'auto'

/** Все значения `BOT_PERIOD` — для отказа словами. */
export const BOT_PERIODS: readonly BotPeriod[] = [...PERIODS, 'auto']

/** Разбор `BOT_PERIOD`. Пусто — прошлая неделя, как до Р-44; чужое — `null`. */
export function parsePeriod(value: string | undefined): BotPeriod | null {
  const period = value?.trim() || 'lastWeek'
  return BOT_PERIODS.find((item) => item === period) ?? null
}

/**
 * Подсказка под выбором: когда придёт ближайшая сводка и за какие дни.
 * Ближайшая — не раньше завтра: сегодняшняя утренняя уже ушла или уйдёт
 * по прежнему файлу.
 */
export function lastDayHint(lastDay: LastDay, today: DateStr): string {
  const { day, through, comes } = infoOf(lastDay)
  const nearest = addDays(weekStart(today), day)
  const to = nearest < today ? addDays(nearest, 7) : nearest
  const from = weekStart(to)
  const [starts, ends] = [dayWithYear(from, today), dayWithYear(to, today)]
  if (lastDay === 'sunday') return `Придёт в ${comes} утром: вся неделя ${starts}–${ends}`
  return `Придёт в ${comes} утром: неделя с ${starts}, по ${through} ${ends}`
}
