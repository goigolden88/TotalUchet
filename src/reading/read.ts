/**
 * Чтение среза одного приложения (Р-05) — без React и без базы.
 *
 * Источник истины — docs/02-Архитектура.md, «Чтение среза». Порядок:
 * доступ к репозиторию, голова ветки по умолчанию, дерево, запись
 * `summary.json`, сверка отпечатка, файл, `parseSummary` ядра.
 *
 * Доступ проверяется до файла: приватный репозиторий без доступа GitHub
 * отдаёт тем же 404, что и несуществующий, и «нет доступа» иначе выглядело
 * бы как «срез не отдаёт». Тексты ошибок клиента ядра написаны для пишущего
 * («нужен Read and write», «отправка отложена»), поэтому здесь — свои,
 * по коду ответа.
 *
 * Читается только `SUMMARY_PATH` ядра (Я-11, Я-16) и, по просьбе, поле
 * `app` из `META_PATH` — `dbName` приложения (Я-24, Р-34) — и файлы ошибок
 * устройств (Я-65, Р-58). Токен приходит параметром и никуда, кроме
 * заголовка запроса, не попадает.
 */

import { isErrorsPath, parseErrors, type DeviceErrors } from '../shared/core/errors.ts'
import { createClient, GitHubError, parseRepo, type TreeEntry } from '../shared/core/github.ts'
import { META_PATH } from '../shared/core/layout.ts'
import { parseSummary, SUMMARY_PATH, type Summary } from '../shared/core/summary.ts'

/** Почему не прочиталось — у каждой причины своё действие человека (Р-05). */
export type Failure = 'badRepo' | 'noAccess' | 'badToken' | 'noRights' | 'limit' | 'offline' | 'other'

/**
 * `dbName` приложения из его `meta.json` (Р-34): `null` — файла или поля
 * `app` нет. Не просили (`withApp`) — поля нет вовсе.
 */
type Named = { dbName?: string | null }

/** Ошибки приложения по его устройствам (Р-58) — только в памяти. */
export type AppErrors = {
  /** Чьи они: репозиторий в «Семье» могли сменить. */
  dataRepo: string
  /** `id` — путь файла: так его ждёт `gatherErrors` ядра. */
  files: { id: string; file: DeviceErrors }[]
  /** Пути, которые не скачались или не разобрались. */
  missed: string[]
}

/** Скачанные файлы ошибок по отпечатку; `null` — не разобрался. Второй раз за запуск не качаются. */
export type ErrorsCache = Map<string, DeviceErrors | null>

/** Ошибки приложения (Р-58). Не просили (`withErrors`) — поля нет вовсе. */
type WithErrors = { errors?: AppErrors }

type Slice =
  /** Новый срез: его — в архив. */
  | { kind: 'new'; sha: string; summary: Summary }
  /** Отпечаток тот же, что у последнего увиденного: файл не качали. */
  | { kind: 'same' }
  /** `summary.json` нет — дело приложения, не ошибка (Я-16). */
  | { kind: 'none'; text: string }
  /** Файл есть, но с формой не сходится: словами ядра. */
  | { kind: 'broken'; text: string }

export type ReadResult = (Slice & Named & WithErrors) | { kind: 'failed'; failure: Failure; text: string }

export type ReadOptions = {
  /** Репозиторий данных «владелец/имя» — из записи человека. */
  dataRepo: string
  token: string
  /** Отпечаток последнего увиденного среза; `null` — не видели. */
  lastSha: string | null
  /**
   * Узнать и `dbName` приложения — ещё один GET (Р-34). Нужно «Семье»,
   * чтобы раздать имена репозиториев; боту — нет.
   */
  withApp?: boolean
  /**
   * Прочитать и файлы ошибок (Р-58): скачанное ложится в этот кеш и второй раз
   * не качается. Нужно «Линии»; боту — нет, он о них и не спрашивает.
   */
  withErrors?: ErrorsCache
  /** Подменяется в тестах. */
  fetch?: typeof globalThis.fetch
}

export const NOT_GIVEN = 'срез не отдаёт'

/** Тексты причин. Имя репозитория — в тексте: его вписал человек, и сверять — с ним. */
export function failureText(failure: Exclude<Failure, 'other'>, dataRepo: string): string {
  switch (failure) {
    case 'badRepo':
      return `не разобрал имя репозитория «${dataRepo}»: нужно «владелец/имя»`
    case 'noAccess':
      return `токен не видит репозиторий ${dataRepo}: опечатка в имени или токен выдан не на него`
    case 'badToken':
      return 'токен не принят: истёк срок, его отозвали или вписали не целиком'
    case 'noRights':
      return `токен видит репозиторий ${dataRepo}, но не читает файлы: нужен доступ Contents: Read-only`
    case 'limit':
      return 'GitHub временно отказывает: исчерпан лимит запросов, попробуй позже'
    case 'offline':
      return 'нет связи'
  }
}

function failed(failure: Failure, dataRepo: string, text?: string): ReadResult {
  return { kind: 'failed', failure, text: text ?? (failure === 'other' ? '' : failureText(failure, dataRepo)) }
}

/**
 * Ошибка → причина. `onInfo` — ошибка на проверке доступа: там 404 значит
 * «не видит», а после неё 404 — уже странность, а не опечатка. Ею же
 * объясняет причины «Копия всей семьи» (`copy.ts`, Р-36).
 */
export function explain(error: unknown, dataRepo: string, offline: boolean, onInfo: boolean): ReadResult {
  // Обрыв связи ловится на самом fetch (`guard`): статус 0 у клиента ядра бывает
  // и у ошибок без сервера — «дерево не поместилось», чужая кодировка.
  if (offline) return failed('offline', dataRepo)
  if (!(error instanceof GitHubError)) {
    return failed('other', dataRepo, error instanceof Error ? error.message : 'неизвестная ошибка')
  }
  if (error.status === 401) return failed('badToken', dataRepo)
  // Ответ оборвался на полпути: запрос прошёл, `guard` обрыва не видел (Я-66).
  if (error.temporary && error.status === 0) return failed('offline', dataRepo)
  if (error.status === 403 || error.status === 429) return failed(error.badToken ? 'noRights' : 'limit', dataRepo)
  if (error.status === 404 && onInfo) return failed('noAccess', dataRepo)
  if (error.status === 404) return failed('other', dataRepo, 'GitHub не нашёл файл, который сам назвал в дереве')
  return failed('other', dataRepo, error.message)
}

/**
 * `fetch`, который помнит обрыв связи. Статус 0 у клиента ядра бывает
 * и у ошибок без сервера, поэтому «нет связи» узнаётся здесь.
 */
export function guard(fetch: typeof globalThis.fetch): { fetch: typeof globalThis.fetch; offline: () => boolean } {
  let offline = false
  return {
    fetch: async (input, init) => {
      try {
        return await fetch(input, init)
      } catch (error) {
        offline = true
        throw error
      }
    },
    offline: () => offline,
  }
}

export type Access = { ok: true; fullName: string } | { ok: false; text: string }

/**
 * Проверка доступа для «Настроек»: видит ли токен репозиторий. Полное имя —
 * чтобы сверить с тем, что вписано (Я-25). Права токена не проверяются (Р-12).
 */
export async function checkAccess({ dataRepo, token, fetch = globalThis.fetch }: Omit<ReadOptions, 'lastSha'>): Promise<Access> {
  let repo: { owner: string; name: string }
  try {
    repo = parseRepo(dataRepo)
  } catch {
    return { ok: false, text: failureText('badRepo', dataRepo) }
  }
  const net = guard(fetch)
  try {
    const info = await createClient({ repo: { ...repo, branch: '' }, token, fetch: net.fetch }).info()
    return { ok: true, fullName: info.fullName }
  } catch (error) {
    const result = explain(error, dataRepo, net.offline(), true)
    return { ok: false, text: result.kind === 'failed' ? result.text : 'не проверено' }
  }
}

/** Поле `app` из текста `meta.json`; не JSON, нет поля или оно не строка — `null`. */
export function appOf(text: string): string | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof data !== 'object' || data === null) return null
  const app = (data as { app?: unknown }).app
  return typeof app === 'string' && app.trim() !== '' ? app.trim() : null
}

/**
 * `dbName` из `meta.json` того же дерева (Я-24, Р-34). Из файла берётся только
 * `app`. Не прочиталось — `null`: срезу это не мешает.
 */
async function dbNameOf(tree: readonly TreeEntry[], blob: (sha: string) => Promise<string>): Promise<string | null> {
  const entry = tree.find((file) => file.path === META_PATH)
  if (!entry) return null
  try {
    return appOf(await blob(entry.sha))
  } catch {
    return null
  }
}

/**
 * Файлы ошибок из того же дерева (Я-65, Р-58). Не кидает: непрочитанное —
 * в `missed`, срезу это не мешает.
 */
async function errorsOf(
  dataRepo: string,
  tree: readonly TreeEntry[],
  blob: (sha: string) => Promise<string>,
  cache: ErrorsCache,
): Promise<AppErrors> {
  const errors: AppErrors = { dataRepo, files: [], missed: [] }
  await Promise.all(
    tree
      .filter(({ path }) => isErrorsPath(path))
      .map(async ({ path, sha }) => {
        try {
          if (!cache.has(sha)) cache.set(sha, parseErrors(await blob(sha)))
        } catch {
          // Не скачалось — спросится при следующем чтении.
        }
        const file = cache.get(sha)
        if (file) errors.files.push({ id: path, file })
        else errors.missed.push(path)
      }),
  )
  return errors
}

/** Срез из дерева: сверка отпечатка, файл, разбор. */
async function sliceOf(tree: readonly TreeEntry[], blob: (sha: string) => Promise<string>, lastSha: string | null): Promise<Slice> {
  const entry = tree.find((file) => file.path === SUMMARY_PATH)
  if (!entry) return { kind: 'none', text: NOT_GIVEN }
  if (entry.sha === lastSha) return { kind: 'same' }
  const text = await blob(entry.sha)
  try {
    return { kind: 'new', sha: entry.sha, summary: parseSummary(text) }
  } catch (error) {
    return { kind: 'broken', text: error instanceof Error ? error.message : 'срез не разобран' }
  }
}

/** Прочитать срез одного приложения. Не кидает: всё, что пошло не так, — в итоге словами. */
export async function readSummary({
  dataRepo,
  token,
  lastSha,
  withApp = false,
  withErrors,
  fetch = globalThis.fetch,
}: ReadOptions): Promise<ReadResult> {
  let repo: { owner: string; name: string }
  try {
    repo = parseRepo(dataRepo)
  } catch {
    return failed('badRepo', dataRepo)
  }

  const net = guard(fetch)

  let branch = ''
  try {
    const info = await createClient({ repo: { ...repo, branch: '' }, token, fetch: net.fetch }).info()
    branch = info.defaultBranch
  } catch (error) {
    return explain(error, dataRepo, net.offline(), true)
  }

  try {
    const client = createClient({ repo: { ...repo, branch }, token, fetch: net.fetch })
    const head = await client.head()
    // Пустой репозиторий: ни одного коммита — ни среза, ни `meta.json`, ни ошибок.
    const tree = head === null ? [] : await client.tree(head)
    // Мимо `net`: обрыв на файле ошибок не должен назвать «нет связи» причиной у среза.
    const aside = createClient({ repo: { ...repo, branch }, token, fetch })
    const reading = withErrors ? errorsOf(dataRepo, tree, (sha) => aside.blob(sha), withErrors) : undefined
    const named: Named = withApp ? { dbName: await dbNameOf(tree, (sha) => client.blob(sha)) } : {}
    const slice = await sliceOf(tree, (sha) => client.blob(sha), lastSha)
    return { ...slice, ...named, ...(reading ? { errors: await reading } : {}) }
  } catch (error) {
    return explain(error, dataRepo, net.offline(), false)
  }
}
