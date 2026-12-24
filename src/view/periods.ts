/**
 * Отрезок экрана и отрезок среза (Р-04).
 *
 * Отрезок экрана считается от сегодня устройства. Отрезки среза — от его дня
 * расчёта `computedOn`, и у срезов, посчитанных в разные дни, «прошлая неделя» —
 * разные недели. Поэтому отрезок среза ищется по концам, а не по месту
 * в списке: не нашёлся — «не известно» с днём расчёта, а не соседняя неделя.
 */

import { summaryPeriods, type PeriodSummary, type Summary, type SummaryPeriod } from '../shared/core/summary.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { shortDate } from './values.ts'

/** Отрезки переключателя «Сводки». Место в `summaryPeriods` ядра — `index`. */
export const CHOICES = [
  { id: 'thisWeek', label: 'Эта неделя', index: 1 },
  { id: 'lastWeek', label: 'Прошлая неделя', index: 0 },
  { id: 'lastMonth', label: 'Прошлый месяц', index: 2 },
  { id: 'thisMonth', label: 'Этот месяц', index: 3 },
] as const

export type Choice = (typeof CHOICES)[number]['id']

/** По умолчанию — идущая неделя (Р-04). */
export const DEFAULT_CHOICE: Choice = 'thisWeek'

/** Отрезок из адреса «Сводки» (Р-51); незнакомый или пустой — по умолчанию. */
export function choiceFrom(value: string | null): Choice {
  return CHOICES.find((item) => item.id === value)?.id ?? DEFAULT_CHOICE
}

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
 */
function goingText(summary: Summary, period: PeriodSummary, today: DateStr): string {
  const { grain, to, through } = period
  if (today <= to) return through === null ? '' : `идёт, по ${shortDate(through)}`
  const [ended, counted] = grain === 'week' ? ['Неделя закончилась', 'посчитана'] : ['Месяц закончился', 'посчитан']
  if (summary.computedOn <= to) {
    const upTo = through !== null && through < summary.computedOn ? `только по ${shortDate(through)}` : 'не до конца'
    return `${ended} ${shortDate(to)}, а ${counted} ${upTo} — открой приложение с сетью`
  }
  if (through !== null && through < to) return `${ended} ${shortDate(to)}, а данные только по ${shortDate(through)}`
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

/** Отрезок среза с теми же зерном и концами, что у отрезка экрана. */
export function findPeriod(summary: Summary, screen: ScreenPeriod): PeriodView {
  const period = summary.periods.find(
    (item) => item.grain === screen.grain && item.from === screen.from && item.to === screen.to,
  )
  if (!period) {
    const what = screen.grain === 'week' ? 'этой недели' : 'этого месяца'
    return { found: false, text: `не известно: срез посчитан ${shortDate(summary.computedOn)}, ${what} в нём нет` }
  }
  return { found: true, period, going: goingText(summary, period, screen.today), upTo: upToDay(summary, period, screen.today) }
}

/** «посчитано ДД.ММ · по записям по ДД.ММ»; записей нет — так и сказано. */
export function freshness(summary: Summary): string {
  const edit = summary.lastEdit === null ? 'записей нет' : `по записям по ${shortDate(summary.lastEdit)}`
  return `посчитано ${shortDate(summary.computedOn)} · ${edit}`
}
