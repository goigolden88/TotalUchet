/**
 * «Зовут» — пункты «требует внимания» последних увиденных срезов (Р-06).
 *
 * По приложениям в их порядке, внутри — как отдал хозяин. Пункта нет —
 * хозяин не зовёт, а не «всё сделано» (Я-21): отсутствие не толкуется.
 *
 * Давний срез о нынешних днях не знает ничего: его пункты — отдельно,
 * в «Давно не проверялось», а «не зовут» говорится только по свежим (Р-42).
 * Делится здесь — одинаково для «Сводки» и бота.
 */

import { daysBetween, type DateStr } from '../shared/core/dates.ts'
import type { Attention, Summary } from '../shared/core/summary.ts'
import { ordered, openLink } from '../app/apps.ts'
import type { App } from '../app/model.ts'
import { formatNumber, shortDate } from './values.ts'

/** Срез давний, если с дня расчёта прошло больше стольких дней; ровно столько — ещё свежий (Р-42). */
export const STALE_AFTER_DAYS = 7

/** Подзаголовок давних срезов. */
export const STALE_TITLE = 'Давно не проверялось'

/** Пункт на экран. */
export type CallItem = {
  key: string
  label: string
  /** Счёт словами; `null` у хозяина — пусто. */
  count: string
  /** «за ДД.ММ» — к какому дню относится. */
  day: string
  basis: string
  /** Адрес экрана приложения: сайт и путь хеш-роутинга. */
  href: string
}

export type CallGroup = { app: App; items: CallItem[] }

/** Приложение с давним срезом: день расчёта — «ДД.ММ»; пунктов может не быть. */
export type StaleGroup = CallGroup & { computedOn: string }

export type Calls = {
  /** Кто зовёт — по свежим срезам; без пунктов приложения здесь нет. */
  groups: CallGroup[]
  /** Все приложения с давним срезом, и без пунктов тоже. */
  stale: StaleGroup[]
  /** Есть ли хоть один свежий срез. Нет — «не зовут» сказать не из чего (Р-42). */
  anyFresh: boolean
  /**
   * Увиден ли хоть один срез. Нет — сказать «не зовут» не из чего:
   * блок не показывается, состояние чтения говорит у каждого приложения.
   */
  anySeen: boolean
}

function item(app: App, attention: Attention): CallItem {
  return {
    key: attention.key,
    label: attention.label,
    count: attention.count === null ? '' : formatNumber(attention.count),
    day: `за ${shortDate(attention.day)}`,
    basis: attention.basis,
    href: openLink(app.site, attention.link),
  }
}

/** Кто зовёт на сегодня — по последним увиденным срезам: `latest` — срез по id приложения. */
export function calls(apps: readonly App[], latest: ReadonlyMap<string, Summary>, today: DateStr): Calls {
  const groups: CallGroup[] = []
  const stale: StaleGroup[] = []
  let anyFresh = false
  for (const app of ordered(apps)) {
    const summary = latest.get(app.id)
    if (!summary) continue
    const items = summary.attention.map((one) => item(app, one))
    if (daysBetween(summary.computedOn, today) > STALE_AFTER_DAYS) {
      stale.push({ app, items, computedOn: shortDate(summary.computedOn) })
      continue
    }
    anyFresh = true
    if (items.length > 0) groups.push({ app, items })
  }
  return { groups, stale, anyFresh, anySeen: anyFresh || stale.length > 0 }
}

/** Фраза вместо пунктов, когда по свежим срезам никто не зовёт. */
export function noCallsText({ anyFresh }: Calls): string {
  return anyFresh ? 'Приложения сейчас не зовут.' : 'Не известно: приложения давно не открывали.'
}

/** Итог у свёрнутого «Зовут»: имена зовущих, «не зовут» или «не известно». */
export function callsBrief({ groups, anyFresh }: Calls): string {
  if (groups.length > 0) return groups.map((group) => group.app.name).join(', ')
  return anyFresh ? 'не зовут' : 'не известно'
}

/** Давние одной строкой: «Полка (20.10), Пруд (18.10)». */
export function staleBrief(stale: readonly StaleGroup[]): string {
  return stale.map((group) => `${group.app.name} (${group.computedOn})`).join(', ')
}
