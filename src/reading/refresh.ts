/**
 * Обновление одного приложения: чтение среза и архив вместе (Р-05, Р-08; Р-11, п. 2).
 *
 * Что бы ни случилось с чтением, показывается последний увиденный срез,
 * если он есть, — со своей датой прочтения. Ошибка одного приложения
 * остальных не трогает: у каждого своё состояние.
 */

import type { App, Seen } from '../app/model.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { dayWithYear, shortDateTime } from '../view/values.ts'
import { NOT_GIVEN, readSummary, type AppErrors, type ErrorsCache, type Failure } from './read.ts'
import { confirm, forgetOldAhead, lastSeen, remember } from './seen.ts'

export type AppState = {
  /** Что показать: свежий или последний увиденный срез. */
  seen: Seen | undefined
  /** `fresh` — прочитан сейчас; остальное — почему нет. */
  status: 'fresh' | 'none' | 'broken' | Failure
  /** Слова состояния; у свежего — пусто. */
  text: string
  /**
   * `dbName` приложения из его `meta.json` (Р-34) — только в памяти.
   * `null` — файла или поля `app` нет; `undefined` — не узнали: не читали
   * или чтение не дошло до дерева.
   */
  dbName?: string | null
  /** Ошибки приложения (Р-58) — только в памяти; `undefined` — чтение не дошло до дерева. */
  errors?: AppErrors
}

/** Прочитать срез приложения и положить новый в архив. Не кидает. */
export async function refreshApp(
  app: Pick<App, 'id' | 'dataRepo'>,
  token: string,
  options: { errors?: ErrorsCache; fetch?: typeof globalThis.fetch; now?: () => string } = {},
): Promise<AppState> {
  const now = options.now ?? (() => new Date().toISOString())
  const last = await lastSeen(app.id)
  const result = await readSummary({
    dataRepo: app.dataRepo,
    token,
    lastSha: last?.sha ?? null,
    withApp: true,
    withErrors: options.errors,
    fetch: options.fetch,
  })
  if (result.kind === 'failed') return { seen: last, status: result.failure, text: result.text }

  const { dbName, errors } = result
  switch (result.kind) {
    case 'new': {
      const seen = await remember(app.id, result.sha, result.summary, now())
      try {
        // Сначала записан новый день, потом режутся старые (Р-53): оборвётся посередине — останутся лишние планы, но не пропадут нужные.
        await forgetOldAhead(app.id, seen.computedOn)
      } catch {
        // Срез уже прочитан и записан; лишнее уберётся при следующем новом дне.
      }
      return { seen, status: 'fresh', text: '', dbName, errors }
    }
    case 'same':
      // Тот же отпечаток бывает только у увиденного, но база могла опустеть между шагами.
      return last
        ? { seen: await confirm(last, now()), status: 'fresh', text: '', dbName, errors }
        : { seen: undefined, status: 'other', text: 'срез пропал из архива — нажми «Обновить»', dbName, errors }
    case 'none':
    case 'broken':
      return { seen: last, status: result.kind, text: result.text, dbName, errors }
  }
}

/**
 * Ошибки после нового чтения (Р-58): чтение не дошло до дерева — остаются прежние;
 * не прочитался один файл — остаётся он же, прочитанный раньше в этом запуске.
 */
export function keepErrors(before: AppErrors | undefined, read: AppErrors | undefined): AppErrors | undefined {
  if (!before || !read || before.dataRepo !== read.dataRepo) return read ?? before
  const kept = before.files.filter(({ id }) => read.missed.includes(id))
  return kept.length === 0 ? read : { ...read, files: [...read.files, ...kept] }
}

/** Состояние, пока не читали: последний увиденный из архива, без сети. */
export function stored(seen: Seen | undefined): AppState {
  return { seen, status: 'fresh', text: '' }
}

/** Состояния, которые — не ошибка: прочитан, срез не отдают или сейчас нет связи. */
const CALM: ReadonlySet<AppState['status']> = new Set(['fresh', 'none', 'offline'])

/** Не ошибка ли — чтобы строку состояния показать спокойно, а не красным. */
export function isCalm(state: AppState): boolean {
  return CALM.has(state.status)
}

/**
 * Итог у свёрнутого блока приложения — на «Экране периода» и в «Семье» (Р-13).
 * Говорит главное: не прочиталось, срез не отдают — или когда посчитан.
 * Пусто — сказать нечего: не читали и в архиве ничего.
 */
export function brief(state: AppState | undefined, today: DateStr): { text: string; error: boolean } | undefined {
  if (!state) return undefined
  if (!isCalm(state)) return { text: 'не прочитан', error: true }
  if (state.status === 'none') return { text: NOT_GIVEN, error: false }
  if (state.seen) return { text: `посчитано ${dayWithYear(state.seen.summary.computedOn, today)}`, error: false }
  return undefined
}

/**
 * Строка состояния над блоком приложения. Свежему — пусто. Без сети —
 * «прочитан ДД.ММ ЧЧ:ММ, сейчас нет связи»; иначе — слова причины и,
 * если есть что показать, когда прочитан показанный срез.
 */
export function stateLine(state: AppState, today: DateStr): string {
  if (state.status === 'fresh') return ''
  const read = state.seen ? `прочитан ${shortDateTime(state.seen.readAt, today)}` : ''
  if (state.status === 'offline') return read ? `${read}, сейчас нет связи` : 'нет связи, срез ещё не читали'
  return read ? `${state.text}; ниже — срез, ${read}` : state.text
}
