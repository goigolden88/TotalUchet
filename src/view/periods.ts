/**
 * Отрезок экрана и отрезок среза (Р-04).
 *
 * Отрезок экрана считается от сегодня устройства. Отрезки среза — от его дня
 * расчёта `computedOn`, и у срезов, посчитанных в разные дни, «прошлая неделя» —
 * разные недели. Поэтому отрезок среза ищется по концам, а не по месту
 * в списке: не нашёлся — «не известно» с днём расчёта, а не соседняя неделя.
 */

import { summaryPeriods, type Grain, type PeriodSummary, type Summary, type SummaryPeriod } from '../shared/core/summary.ts'
import { addDays, formatMonth, formatPeriod, isDateStr, monthOf, monthPeriod, weekPeriod, type DateStr, type Period } from '../shared/core/dates.ts'
import { dayWithYear } from './values.ts'

/** Четыре нынешних отрезка — боту и старым адресам. Место в `summaryPeriods` ядра — `index`. */
export const CHOICES = [
  { id: 'thisWeek', label: 'Эта неделя', index: 1 },
  { id: 'lastWeek', label: 'Прошлая неделя', index: 0 },
  { id: 'lastMonth', label: 'Прошлый месяц', index: 2 },
  { id: 'thisMonth', label: 'Этот месяц', index: 3 },
] as const

export type Choice = (typeof CHOICES)[number]['id']

/** Отрезок экрана и день, от которого он посчитан: по нему видно, идёт отрезок или закончился (Р-39). */
export type ScreenPeriod = SummaryPeriod & { today: DateStr }

/** Отрезок экрана на сегодня: те же четыре, что у среза, посчитанного сегодня. */
export function screenPeriod(choice: Choice, today: DateStr): ScreenPeriod {
  const found = CHOICES.find((item) => item.id === choice) ?? CHOICES[0]
  const period = summaryPeriods(today)[found.index]
  if (!period) throw new Error(`Нет отрезка ${choice}`)
  return { ...period, today }
}

/** Прошлый отрезок того же зерна — рядом с идущим (Р-45); отрезок закончился — `null`. */
export function previousPeriod(screen: ScreenPeriod): ScreenPeriod | null {
  if (screen.today < screen.from || screen.today > screen.to) return null
  return screenPeriod(screen.grain === 'week' ? 'lastWeek' : 'lastMonth', screen.today)
}

/**
 * Старый ли отрезок — не один из четырёх нынешних (Р-54). Решается только
 * здесь: слова нынешнего рассчитаны на сегодня, а у старого — свои, без советов.
 */
export function isOld({ grain, from, to, today }: ScreenPeriod): boolean {
  return !summaryPeriods(today).some((period) => period.grain === grain && period.from === from && period.to === to)
}

// ─── «Экран периода»: адрес, соседи, заголовок (Р-54) ──────────────────────

/** Имя экрана — для справки и адреса, который не разобрался: обычно в заголовке сам отрезок. */
export const PERIOD_TITLE = 'Экран периода'

/** Маршрут экрана: постоянный — на него ведут «Линия» и «Как было». */
export const PERIOD_PATH = '/period'

/**
 * Раньше этого дня отрезков нет: такой год в адресе — опечатка, архива за
 * него не бывает.
 */
const FIRST_DAY: DateStr = '1001-01-01'

/** Адрес отрезка; `from` — его начало. */
export function periodHref(grain: Grain, from: DateStr): string {
  return `${PERIOD_PATH}?${new URLSearchParams({ grain, from })}`
}

/**
 * Старая закладка на отрезок главного экрана, `/?period=lastWeek`, — адрес
 * «Экрана периода»; значение незнакомое или пустое — `null`.
 */
export function oldBookmark(value: string | null, today: DateStr): string | null {
  const choice = CHOICES.find((item) => item.id === value)
  if (!choice) return null
  const { grain, from } = screenPeriod(choice.id, today)
  return periodHref(grain, from)
}

function periodWith(grain: Grain, day: DateStr): Period {
  return grain === 'week' ? weekPeriod(day) : monthPeriod(monthOf(day))
}

/**
 * Отрезок из адреса: любой его день приводится к началу. Кривая дата, чужое
 * зерно, будущее — `null`. Проверка — до функций дат ядра: на кривой они кидают.
 */
export function periodFrom(grain: string | null, from: string | null, today: DateStr): ScreenPeriod | null {
  if (grain !== 'week' && grain !== 'month') return null
  if (from === null || !isDateStr(from) || from < FIRST_DAY) return null
  const period = periodWith(grain, from)
  return period.from > today ? null : { grain, ...period, today }
}

/** Соседние отрезки: раньше — не дальше `start`, начала архива; позже — до идущего. Дальше края — `null`. */
export function neighbours(screen: ScreenPeriod, start: DateStr | null): { earlier: ScreenPeriod | null; later: ScreenPeriod | null } {
  const { grain, today } = screen
  const earlier = { grain, today, ...periodWith(grain, addDays(screen.from, -1)) }
  const later = { grain, today, ...periodWith(grain, addDays(screen.to, 1)) }
  return { earlier: start !== null && earlier.from >= start ? earlier : null, later: later.from <= today ? later : null }
}

/** «8–14 декабря», «ноябрь 2026»; у недели другого года — с годом. */
export function periodName({ grain, from, to, today }: ScreenPeriod): string {
  if (grain === 'month') return formatMonth(monthOf(from))
  const year = today.slice(0, 4)
  const name = formatPeriod({ from, to })
  return from.startsWith(year) && to.startsWith(year) ? name.slice(0, -(year.length + 1)) : name
}

/** Заголовок экрана: «Неделя 8–14 декабря», «Ноябрь 2026». */
export function periodTitle(screen: ScreenPeriod): string {
  const name = periodName(screen)
  return screen.grain === 'week' ? `Неделя ${name}` : `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`
}

/** Что показать по отрезку одного среза. `going` — `goingText`, `upTo` — `upToDay`. */
export type PeriodView =
  | { found: true; period: PeriodSummary; going: string; upTo: DateStr | null }
  | { found: false; text: string }

/**
 * Досчитан ли отрезок — строка под свежестью, одна на экран, связки и бота (Р-39).
 *
 * Сегодня внутри отрезка — «идёт, по ДД.ММ». Закончился — назван он сам и его
 * последний день (Р-46): фразу читают и отдельно от переключателя, в сообщении
 * бота. Срез посчитан не позже последнего дня — «посчитана не до конца»:
 * и срез последнего дня не видел его вечера. День расчёта не повторяется,
 * он строкой выше; числа верны по более ранний день — «посчитана только по».
 * Посчитан позже, но данные кончаются раньше отрезка — «данные только по»:
 * открыть приложение мало. Досчитан — пусто, без «окончательно»: он
 * не заморожен (Я-21).
 *
 * У старого отрезка (Р-54) — `behindText`, без совета.
 */
function goingText(summary: Summary, period: PeriodSummary, screen: ScreenPeriod): string {
  const { grain, to, through } = period
  const { today } = screen
  if (isOld(screen)) return behindText(summary, period, today)
  const day = (each: DateStr) => dayWithYear(each, today)
  if (today <= to) return through === null ? '' : `идёт, по ${day(through)}`
  const [ended, counted] = grain === 'week' ? ['Неделя закончилась', 'посчитана'] : ['Месяц закончился', 'посчитан']
  if (summary.computedOn <= to) {
    const upTo = through !== null && through < summary.computedOn ? `только по ${day(through)}` : 'не до конца'
    return `${ended} ${day(to)}, а ${counted} ${upTo} — открой приложение с сетью`
  }
  if (through !== null && through < to) return `${ended} ${day(to)}, а данные только по ${day(through)}`
  return ''
}

/**
 * День, по который верны числа отстающего отрезка, — для строки, стоящей вдали
 * от своей свежести (Р-47). Посчитано по сегодня или отрезок досчитан — `null`.
 */
function upToDay({ computedOn }: Summary, { to, through }: PeriodSummary, today: DateStr): DateStr | null {
  const day = through ?? computedOn
  const isBehind = today <= to ? day < today : computedOn <= to || day < to
  return isBehind ? day : null
}

/**
 * Недосчитанный закончившийся отрезок — коротко, для «Как было» и «Экрана
 * периода» (Р-51, Р-54). «Открой приложение» здесь не говорится: давний отрезок
 * срез уже не досчитает. Досчитан — пусто.
 */
function behindText(summary: Summary, period: PeriodSummary, today: DateStr): string {
  const upTo = upToDay(summary, period, today)
  if (upTo === null) return ''
  return `${summary.computedOn <= period.to ? 'посчитано только по' : 'данные только по'} ${dayWithYear(upTo, today)}`
}

/** Досчитан ли отрезок — коротко, без совета: одно на «Линию» и «Как было» (Р-51). `view` — отрезок этого среза. */
export function shortNote(summary: Summary, view: Extract<PeriodView, { found: true }>, today: DateStr): string {
  return today <= view.period.to ? view.going || 'идёт' : behindText(summary, view.period, today)
}

/** Отрезок среза с теми же зерном и концами, что у отрезка экрана. */
export function findPeriod(summary: Summary, screen: ScreenPeriod): PeriodView {
  const period = summary.periods.find(
    (item) => item.grain === screen.grain && item.from === screen.from && item.to === screen.to,
  )
  if (!period) {
    const what = screen.grain === 'week' ? 'этой недели' : 'этого месяца'
    return { found: false, text: `не известно: срез посчитан ${dayWithYear(summary.computedOn, screen.today)}, ${what} в нём нет` }
  }
  return { found: true, period, going: goingText(summary, period, screen),upTo: upToDay(summary, period, screen.today) }
}

/** «посчитано ДД.ММ · по записям по ДД.ММ»; день другого года — с годом, записей нет — так и сказано. */
export function freshness(summary: Summary, today: DateStr): string {
  const edit = summary.lastEdit === null ? 'записей нет' : `по записям по ${dayWithYear(summary.lastEdit, today)}`
  return `посчитано ${dayWithYear(summary.computedOn, today)} · ${edit}`
}
