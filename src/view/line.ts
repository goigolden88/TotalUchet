/**
 * «Линия» — главный экран (Р-55): одна ось на всю семью, свежее сверху.
 *
 * Две функции: планы вперёд (`plansAhead`) и узлы прошлого (`pastLine`).
 * Только раскладка (Я-15): план — как его назвало приложение, строка узла —
 * первая в порядке хозяина, где есть что показать; чисел никто не сравнивает
 * и не складывает. Без React и без базы.
 */

import { ordered, openLink } from '../app/apps.ts'
import type { App } from '../app/model.ts'
import type { AppState } from '../reading/refresh.ts'
import { readAhead, stillAhead, type Ahead } from '../shared/core/ahead.ts'
import {
  addDays,
  addMonths,
  daysBetween,
  formatDateLong,
  isMonthStr,
  monthName,
  monthOf,
  monthPeriod,
  weekPeriod,
  weeksEndingIn,
  type DateStr,
  type MonthStr,
  type Period,
} from '../shared/core/dates.ts'
import type { Grain, Summary } from '../shared/core/summary.ts'
import { earliest, latestFirst } from './archive.ts'
import { STALE_AFTER_DAYS } from './attention.ts'
import { rowState } from './block.ts'
import { NOTHING_LIVE } from './division.ts'
import { PAST_LENGTH } from './past.ts'
import { findPeriod, periodHref, periodName, periodTitle, shortNote, type ScreenPeriod } from './periods.ts'
import { statesOn, type Archive } from './picture.ts'
import { formatValue, shortDate } from './values.ts'

// ─── Впереди ───────────────────────────────────────────────────────────────

/** Сколько ближайших планов видно сразу; сегодняшние и завтрашние — сверх этого, все. */
export const NEAREST_PLANS = 3

/** Раздел у кого-то есть, а планов ни одного. */
export const NO_PLANS = 'Планов впереди нет'

/** План — строка узла. `stale` — «по срезу от ДД.ММ» у давнего среза, у свежего пусто. */
export type PlanRow = { id: string; app: string; name: string; href: string; stale: string }

/** Один срок: `when` — день или месяц, `caption` — он же словами; строки — в порядке «Семьи». */
export type PlanNode = { when: DateStr | MonthStr; caption: string; rows: PlanRow[] }

/** Сколько планов приложение не поместило в срез (`rest`). */
export type RestRow = { id: string; text: string; stale: string }

/**
 * Планы семьи, дальние выше. `near` — видно сразу, `far` — остальные одной
 * строкой, внутри по месяцам. `rest` — чего приложения не поместили в срез.
 */
export type PlansAhead = {
  near: PlanNode[]
  far: { title: string; months: { month: MonthStr; name: string; nodes: PlanNode[] }[] } | null
  rest: RestRow[]
}

type Plan = { when: Ahead['when']; row: PlanRow }

/** «25 декабря» — без года. */
export function dayWords(day: DateStr): string {
  return formatDateLong(day).split(' ').slice(0, 2).join(' ')
}

function whenWords(when: DateStr | MonthStr, today: DateStr): string {
  // Дальше года — с годом: иначе «12 января» читалось бы ближайшим.
  const year = when.slice(0, 7) >= addMonths(monthOf(today), 12) ? ` ${when.slice(0, 4)}` : ''
  if (isMonthStr(when)) {
    return when === monthOf(today) ? 'в этом месяце' : `${monthName(Number(when.slice(5, 7)))}${year}, день не назван`
  }
  const day = `${dayWords(when)}${year}`
  if (when === today) return `сегодня · ${day}`
  return when === addDays(today, 1) ? `завтра · ${day}` : day
}

/** Порядок сроков: ближние первыми, месяц без дня — после всех своих дней. */
const placeOf = (when: DateStr | MonthStr) => (isMonthStr(when) ? `${when}-99` : when)

/** Планы одного срока — в один узел; `plans` — ближние первыми, узлы — дальние выше. */
function planNodes(plans: readonly Plan[], today: DateStr): PlanNode[] {
  const nodes = new Map<string, PlanNode>()
  for (const { when, row } of plans) {
    const node = nodes.get(when) ?? { when, caption: whenWords(when, today), rows: [] }
    node.rows.push(row)
    nodes.set(when, node)
  }
  return [...nodes.values()].reverse()
}

/** «Дальше — 9, до мая» и месяцы внутри, дальние выше. */
function farPlans(plans: readonly Plan[], today: DateStr): PlansAhead['far'] {
  const last = plans.at(-1)?.when.slice(0, 7)
  if (last === undefined) return null
  const months = [...new Set(plans.map(({ when }) => when.slice(0, 7)))].reverse()
  return {
    title: `Дальше — ${plans.length}, до ${dayWords(`${last}-01`).split(' ')[1]}`,
    months: months.map((month) => {
      const name = monthName(Number(month.slice(5, 7)))
      return {
        month,
        name: `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`,
        nodes: planNodes(plans.filter(({ when }) => when.slice(0, 7) === month), today),
      }
    }),
  }
}

/**
 * Планы семьи из последних срезов: `latest` — срез по id приложения. Раздел
 * читает `readAhead` ядра, хоть срез и из архива: старая сборка клала его туда
 * без проверки. Прошедшее прячется: приложение давно не открывали — его
 * «завтра» могло пройти. `null` — раздела нет ни у кого: приложения планов
 * ещё не отдают, и сказать «планов нет» не из чего.
 */
export function plansAhead(apps: readonly App[], latest: ReadonlyMap<string, Summary>, today: DateStr): PlansAhead | null {
  const plans: Plan[] = []
  const rest: RestRow[] = []
  let isGiven = false
  for (const app of ordered(apps)) {
    const summary = latest.get(app.id)
    const list = readAhead(summary?.ahead)
    if (!summary || !list) continue
    isGiven = true
    const isStale = daysBetween(summary.computedOn, today) > STALE_AFTER_DAYS
    const stale = isStale ? `по срезу от ${shortDate(summary.computedOn)}` : ''
    for (const { key, name, when, link } of list.items) {
      if (!stillAhead(when, today)) continue
      plans.push({ when, row: { id: `${app.id}:${key}`, app: app.name, name, href: openLink(app.site, link), stale } })
    }
    if (list.rest > 0) rest.push({ id: app.id, text: `${app.name}: ещё ${list.rest} — в самом приложении`, stale })
  }
  if (!isGiven) return null

  // Сортировка устойчива: в один срок — порядок «Семьи», внутри приложения — его собственный.
  plans.sort((a, b) => placeOf(a.when).localeCompare(placeOf(b.when)))
  const tomorrow = addDays(today, 1)
  const soon = plans.filter(({ when }) => !isMonthStr(when) && when <= tomorrow).length
  const seen = Math.max(NEAREST_PLANS, soon)
  return { near: planNodes(plans.slice(0, seen), today), far: farPlans(plans.slice(seen), today), rest }
}

// ─── Прошлое ───────────────────────────────────────────────────────────────

/** Сколько последних закончившихся недель стоят на линии узлами; дальше — месяцы. */
export const PAST_WEEKS = 4

/** Сколько закончившихся месяцев на линии — на глубину «Как было». */
export const PAST_MONTHS = PAST_LENGTH.month

/** Среза нет ни у одного приложения: не известно, а не ноль. */
export const NO_SLICE_ANYWHERE = 'Не известно: среза нет ни у кого.'

/** Приложение в узле одной строкой: `more` — сколько у него ещё строк, где есть что показать. */
export type PastRow = { id: string; app: string; label: string; value: string; more: number; note: string }

/**
 * Неделя или месяц на линии. `title` — на экране, `name` — для чтения с экрана,
 * `day` — для `<time>`. `quiet` — чего нет: «Без записей», «среза нет».
 */
export type PastNode = {
  key: string
  title: string
  name: string
  dates: string
  day: DateStr | MonthStr
  href: string
  rows: PastRow[]
  quiet: string[]
}

/** Месяц ещё и со своими неделями, которых на линии отдельно нет; `back` — сколько месяцев назад. */
export type LineNode = PastNode & { back: number; weeks: PastNode[] }

/** `earlier` — месяц, следующий за последним на линии, если архив длиннее. */
export type PastLine = { nodes: LineNode[]; earlier: { name: string; href: string } | null }

/**
 * Прошлое семьи, свежее сверху: идущие неделя и месяц, последние закончившиеся
 * недели, дальше месяцы — не раньше начала архива. Срез для узла выбирает
 * `statesOn` — то же место, что у «Экрана периода»: открытая неделя скажет
 * то же самое.
 */
export function pastLine(apps: readonly App[], states: ReadonlyMap<string, AppState>, archive: Archive, today: DateStr): PastLine {
  const family = ordered(apps)
  // Поздние сверху — один раз на все узлы: в архиве за год сотни срезов.
  const sorted: Archive = new Map(family.map((app) => [app.id, latestFirst(archive.get(app.id) ?? [])]))
  const all = [...sorted.values()].flat()
  const start: Record<Grain, DateStr | null> = { week: earliest(all, 'week'), month: earliest(all, 'month') }

  const onScreen = (grain: Grain, periods: readonly Period[]): ScreenPeriod[] => {
    const first = start[grain]
    return periods.filter(({ from }) => first !== null && from >= first).map((period) => ({ grain, ...period, today }))
  }
  const node = (screen: ScreenPeriod, title?: string) => pastNode(family, statesOn(family, states, sorted, screen), screen, title)

  const thisWeek = onScreen('week', [weekPeriod(today)])
  const weeks = onScreen('week', Array.from({ length: PAST_WEEKS }, (_, index) => weekPeriod(addDays(today, -7 * (index + 1)))))
  const shown = new Set([...thisWeek, ...weeks].map(({ from }) => from))

  const monthBack = (back: number) => onScreen('month', [monthPeriod(addMonths(monthOf(today), -back))])
  const monthNodes = (back: number, title?: string): LineNode[] =>
    monthBack(back).map((screen) => {
      const own = weeksEndingIn(screen).filter(({ from, to }) => !shown.has(from) && to < today)
      return { ...node(screen, title), back, weeks: onScreen('week', own.reverse()).map((week) => node(week)) }
    })
  const single = (each: PastNode): LineNode => ({ ...each, back: 0, weeks: [] })

  const [earlier] = monthBack(PAST_MONTHS + 1)
  return {
    nodes: [
      ...thisWeek.map((screen) => single(node(screen, 'Эта неделя'))),
      ...monthNodes(0, 'Этот месяц'),
      ...weeks.map((screen) => single(node(screen))),
      ...Array.from({ length: PAST_MONTHS }, (_, index) => monthNodes(index + 1)).flat(),
    ],
    earlier: earlier ? { name: periodName(earlier), href: periodHref('month', earlier.from) } : null,
  }
}

/** Узел: `then` — срезы приложений на этом отрезке, `title` — у идущего, у прочих — сам отрезок. */
function pastNode(apps: readonly App[], then: ReadonlyMap<string, AppState>, screen: ScreenPeriod, title?: string): PastNode {
  const rows: PastRow[] = []
  const empty: string[] = []
  const noSlice: string[] = []
  for (const app of apps) {
    const summary = then.get(app.id)?.seen?.summary
    const view = summary && findPeriod(summary, screen)
    if (!summary || !view?.found) {
      noSlice.push(app.name)
      continue
    }
    const { metrics } = view.period
    // Прошлый отрезок здесь не в счёт: ноль рядом с непустой прошлой неделей — всё равно ноль.
    const live = 'unknown' in metrics ? [] : metrics.filter(({ value }) => rowState(value) === 'live')
    const [first] = live
    if (!first) {
      empty.push(app.name)
      continue
    }
    rows.push({
      id: app.id,
      app: app.name,
      label: first.label,
      value: formatValue(first.value).text,
      more: live.length - 1,
      note: shortNote(summary, view, screen.today),
    })
  }
  const name = periodTitle(screen)
  return {
    key: `${screen.grain}:${screen.from}`,
    title: title ?? name,
    name,
    dates: title === undefined ? '' : periodName(screen),
    day: screen.grain === 'month' ? monthOf(screen.from) : screen.from,
    href: periodHref(screen.grain, screen.from),
    rows,
    quiet: quietLines(rows.length > 0, empty, noSlice),
  }
}

/** Ноль и «не известно» — разными строками; пусто у всех — одной, без имён. */
function quietLines(isAnyLive: boolean, empty: readonly string[], noSlice: readonly string[]): string[] {
  if (!isAnyLive && noSlice.length === 0) return [NOTHING_LIVE]
  if (!isAnyLive && empty.length === 0) return [NO_SLICE_ANYWHERE]
  const lines: string[] = []
  if (empty.length > 0) lines.push(`Без записей: ${empty.join(', ')}`)
  if (noSlice.length > 0) lines.push(`Не известно, среза нет: ${noSlice.join(', ')}`)
  return lines
}
