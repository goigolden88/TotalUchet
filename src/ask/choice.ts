/**
 * «Спросить ИИ» (Р-41): какие приложения входят в файл — без React и без базы.
 *
 * Помнятся только нажатия человека — снятые и включённые вручную, а не список
 * выбранных: новое приложение «Семьи» тогда появляется выбранным само.
 */

/** Выбор человека — id записей «Семьи». Лежит в `settings` устройства. */
export type AskChoice = { on: readonly string[]; off: readonly string[] }

/** Ключ в `settings`. */
export const CHOICE_KEY = 'askApps'

export const NO_CHOICE: AskChoice = { on: [], off: [] }

/** `dbName` приложения с деньгами: само в файл не входит, пока человек не включит. */
const MONEY_APP = 'zloty'

/** Единицы и оговорки приложений по `dbName` — чтобы ИИ не гадал. Незнакомое — без подсказки. */
const UNIT_HINTS: Readonly<Record<string, string>> = {
  zloty: 'суммы — целые в минимальных единицах валюты: 123456 RUB = 1234,56 ₽; переводы между своими счетами — не траты',
  trapeza: 'калории порции: граммы × `kcal100` / 100 или порции × `kcalPortion`; не у всех блюд они есть',
  deluvremya: '`minutes` — минуты',
  dnevniki: 'дата вида 2026-11 — известен только месяц',
  avto: '`amount` и `price` — в обычных единицах валюты, не в копейках',
}

export function unitHint(dbName: string | null): string | null {
  return dbName !== null && Object.hasOwn(UNIT_HINTS, dbName) ? (UNIT_HINTS[dbName] ?? null) : null
}

export function isMoney(dbName: string | null | undefined): boolean {
  return dbName === MONEY_APP
}

/** Нажимал ли человек это приложение: тогда `dbName` для выбора не нужен. */
export function isDecided(choice: AskChoice, id: string): boolean {
  return choice.on.includes(id) || choice.off.includes(id)
}

/** Входит ли приложение. Не нажимали — входит, если не с деньгами; `dbName` не узнан — входит. */
export function isPicked(choice: AskChoice, id: string, dbName: string | null | undefined): boolean {
  if (choice.on.includes(id)) return true
  if (choice.off.includes(id)) return false
  return !isMoney(dbName)
}

export function withPick(choice: AskChoice, id: string, on: boolean): AskChoice {
  const rest = (ids: readonly string[]) => ids.filter((each) => each !== id)
  return { on: on ? [...rest(choice.on), id] : rest(choice.on), off: on ? rest(choice.off) : [...rest(choice.off), id] }
}

/** Выбор из базы: испорченное или пустое — как будто не нажимали. */
export function choiceFrom(value: unknown): AskChoice {
  const ids = (list: unknown) => (Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : [])
  if (typeof value !== 'object' || value === null) return NO_CHOICE
  const { on, off } = value as { on?: unknown; off?: unknown }
  return { on: ids(on), off: ids(off) }
}
