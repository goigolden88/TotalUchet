/**
 * Чтение срезов — одно на «Линию» и «Семью» (Р-13).
 *
 * Архив, проход чтения и «Обновить» живут здесь, над маршрутами, а экраны
 * их только показывают: иначе состояние пропадало бы при переходе между
 * вкладками, и два экрана держали бы два разных итога. Здесь же — собранные
 * узлы прошлого на «Линии» (Р-55).
 *
 * Сам провайдер не читает. Читает экран — `useReadOnOpen`: при открытии (Р-05)
 * и при возвращении в приложение, если пора (Р-40); в фоне — нет. «Экран
 * периода» — раз за запуск, если до него никто не читал: `readOnce` (Р-54). Сразу — последние увиденные срезы из архива: без сети это
 * всё, что есть. Каждое приложение читается само по себе, ошибка одного
 * не трогает остальных.
 *
 * После прохода — имена репозиториев соседям в пустые места общей базы
 * (Р-34): `dbName` каждого узнаёт само чтение. Что лежит в общей базе,
 * держится здесь же — «Семья» сверяет с ним список. Тем же проходом — ошибки
 * приложений (Р-58): только в памяти, показывает их «Линия».
 */

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { config } from '../app/config.ts'
import type { App } from '../app/model.ts'
import { isCutOff, isDue, isNewDay, type LastRead } from '../reading/again.ts'
import type { ErrorsCache } from '../reading/read.ts'
import { brief, keepErrors, refreshApp, stored, type AppState } from '../reading/refresh.ts'
import { shareRepos } from '../reading/repos.ts'
import { lastSeenAll } from '../reading/seen.ts'
import { family } from '../shared/core/db.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { useToday } from '../shared/ui/useToday.ts'
import type { ErrorItem, HiddenErrors } from '../view/errors.ts'
import type { PastLine } from '../view/line.ts'
import { useApps } from './useApps.ts'
import { useHiddenErrors } from './useHiddenErrors.ts'
import { usePastLine } from './usePastLine.ts'
import { currentToken, reloadToken, useToken } from './useToken.ts'

export type Reading = {
  /** Приложения в порядке человека; `null` — ещё читаются из базы. */
  apps: App[] | null
  /** Токен «семья» (Р-33); `undefined` — ещё читается, `null` — не вписан. */
  token: string | null | undefined
  /** Состояние по id приложения. */
  states: ReadonlyMap<string, AppState>
  /** Сколько приложений ещё читается. */
  reading: number
  /** Прочитать все заново. Без токена или приложений — ничего. */
  refresh: () => void
  /** Прочитать, если за этот запуск ещё не читали (Р-54). */
  readOnce: () => void
  /**
   * Прочитать заново, если пора (Р-40): `return` — человек вернулся
   * в приложение, `day` — на открытом экране сменился день.
   */
  reread: (why: 'return' | 'day') => void
  /** Имена репозиториев в общей базе устройства по `dbName`; `undefined` — ещё читаются. */
  repos: Readonly<Record<string, string>> | undefined
  /** Записать имя в общую базу — действие человека, занятое переписывается (Я-37). */
  writeRepo: (dbName: string, repo: string) => Promise<void>
  /** Узлы прошлого на «Линии» (Р-55); `null` — ещё не собраны. */
  past: PastLine | null
  /** «Линия» открыта: узлы собираются только при ней. Возвращает «закрыта». */
  openLine: () => () => void
  /** Приложение дочитывает прежние недели (Р-56): узлы ждут его конца. Возвращает «дочитано». */
  holdPast: () => () => void
  /** Скрытые ошибки приложений (Р-58); `undefined` — ещё читаются. Здесь, а не на экране: «Назад» на «Линию» застаёт их уже прочитанными, и лента не прыгает. */
  hiddenErrors: HiddenErrors | undefined
  hideErrors: (app: string, items: readonly ErrorItem[]) => void
}

const ReadingContext = createContext<Reading | null>(null)

export function ReadingProvider({ children }: { children: ReactNode }) {
  const token = useToken()
  const apps = useApps()

  const [states, setStates] = useState<ReadonlyMap<string, AppState>>(new Map())
  const [reading, setReading] = useState(0)
  const [repos, setRepos] = useState<Readonly<Record<string, string>> | undefined>(undefined)
  // Итоги прежнего прохода — другого токена или списка — не показываются.
  const pass = useRef(0)
  // Последний проход и его токен — по нему решается, пора ли читать снова (Р-40).
  const last = useRef<(LastRead & { token: string }) | null>(null)
  // Файлы ошибок по отпечатку (Р-58): за запуск каждый качается один раз.
  const errorFiles = useRef<ErrorsCache>(new Map())

  // Общая база не открылась — прежнее остаётся: строки сверки просто нет.
  const reloadRepos = useCallback(async () => {
    try {
      setRepos((await family.read()).repos)
    } catch {
      // Сказать нечего: чтение срезов от этого не зависит.
    }
  }, [])

  useEffect(() => {
    void reloadRepos()
  }, [reloadRepos])

  const writeRepo = useCallback(
    async (dbName: string, repo: string) => {
      await family.setRepo(dbName, repo)
      await reloadRepos()
    },
    [reloadRepos],
  )

  const appsKey = apps?.map((app) => `${app.id}:${app.dataRepo}`).join('|')

  // Архив — сразу: без сети это всё, что есть.
  useEffect(() => {
    if (!apps) return
    let alive = true
    void lastSeenAll(apps.map((app) => app.id)).then((found) => {
      if (!alive) return
      setStates((before) => {
        const next = new Map(before)
        for (const app of apps) if (!next.has(app.id)) next.set(app.id, stored(found.get(app.id)))
        return next
      })
    })
    return () => {
      alive = false
    }
    // Список сравнивается по appsKey: новый массив с теми же репозиториями — не повод читать заново.
  }, [appsKey])

  const refresh = useCallback(() => {
    if (!token || !apps || apps.length === 0) return
    const current = ++pass.current
    setReading(apps.length)
    const mine = { at: Date.now(), running: true, cutOff: false, token }
    last.current = mine
    const statuses: AppState['status'][] = []
    // Соседнее приложение могло вписать своё имя, пока нас не было.
    void reloadRepos()
    const dbNames = new Map<string, string | null>()
    const reads = apps.map((app) =>
      refreshApp(app, token, { errors: errorFiles.current }).then((state) => {
        if (pass.current !== current) return
        if (state.dbName !== undefined) dbNames.set(app.id, state.dbName)
        setStates((before) => {
          // Чтение не дошло до дерева — прежние `dbName` и ошибки не забываются.
          const was = before.get(app.id)
          const known = state.dbName === undefined ? was?.dbName : state.dbName
          return new Map(before).set(app.id, { ...state, dbName: known, errors: keepErrors(was?.errors, state.errors) })
        })
        statuses.push(state.status)
        if (statuses.length === apps.length) {
          mine.running = false
          mine.cutOff = isCutOff(statuses)
        }
        setReading((left) => left - 1)
      }),
    )
    void Promise.all(reads).then(async () => {
      if (pass.current !== current) return
      try {
        await shareRepos(apps, dbNames, config.dbName)
      } catch {
        // Общая база не открылась — имена впишутся при следующем чтении.
      }
      await reloadRepos()
    })
    // Список сравнивается по appsKey: новый массив с теми же репозиториями — не повод читать заново.
  }, [token, appsKey])

  const readOnce = useCallback(() => {
    if (last.current === null) refresh()
  }, [refresh])

  const reread = useCallback(
    (why: 'return' | 'day') => {
      // Токен сменился — чтение начнёт он сам, вместе с новым `refresh`: второго прохода не нужно.
      if (last.current?.token !== currentToken()) return
      const due = why === 'day' ? isNewDay : isDue
      if (due(last.current, Date.now())) refresh()
    },
    [refresh],
  )

  const { past, openLine, holdPast } = usePastLine(apps, states, reading)
  const { hiddenErrors, hideErrors } = useHiddenErrors(apps, states)

  return (
    <ReadingContext.Provider
      value={{ apps, token, states, reading, refresh, readOnce, reread, repos, writeRepo, past, openLine, holdPast, hiddenErrors, hideErrors }}
    >
      {children}
    </ReadingContext.Provider>
  )
}

export function useReading(): Reading {
  const reading = useContext(ReadingContext)
  if (!reading) throw new Error('useReading — только внутри ReadingProvider')
  return reading
}

/**
 * Итог у свёрнутого блока приложения (Р-13): слова — `brief`, ошибка — красным.
 * Пусто — `undefined`: `Fold` тогда не ставит «·» у заголовка.
 */
export function foldSummary(state: AppState | undefined, today: DateStr): ReactNode {
  const said = brief(state, today)
  if (!said) return undefined
  return said.error ? <span className="error">{said.text}</span> : said.text
}

/**
 * Чтение при открытии экрана (Р-05, Р-13). Новый токен или поправленный
 * список — тоже повод: `refresh` меняется вместе с ними. Токен «семья»
 * перечитывается при открытии: его могли заменить или забыть в соседнем
 * приложении (Р-33).
 *
 * Возвращение в приложение — тоже открытие (Р-40): сменился день, прошёл час
 * или прошлое чтение оборвала связь. Слушается только `visibilitychange`:
 * `focus` приходит следом за ним, а сам по себе — у окна, которое и так видно.
 * Экран открыт в полночь — читает смена дня.
 */
export function useReadOnOpen(): Reading {
  const reading = useReading()
  const { refresh, reread } = reading
  const day = useToday()
  const busy = reading.reading > 0

  useEffect(() => {
    void reloadToken()
  }, [])
  useEffect(refresh, [refresh])

  useEffect(() => {
    let alive = true
    const onVisibility = () => rereadVisible(reread, 'return', () => alive)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [reread])

  // `busy` — чтобы полночь, заставшая чтение, не пропала: день сверяется и когда оно кончилось.
  useEffect(() => {
    if (busy) return
    let alive = true
    rereadVisible(reread, 'day', () => alive)
    return () => {
      alive = false
    }
  }, [day, busy, reread])

  return reading
}

/**
 * Спросить, пора ли, — только у видимого экрана и после токена: сменённый
 * в соседнем приложении запускает чтение сам, и старым читать уже незачем.
 */
function rereadVisible(reread: Reading['reread'], why: 'return' | 'day', alive: () => boolean): void {
  if (document.visibilityState !== 'visible') return
  void reloadToken().then(() => {
    if (alive() && document.visibilityState === 'visible') reread(why)
  })
}
