/**
 * Записи приложений для «Спросить ИИ» (Р-41): выбор человека и чтение за период.
 *
 * Читается само — при открытии экрана, смене периода и приложений. Скачанные
 * файлы и уложенные приложения живут, пока открыт экран: перечитать заново —
 * выйти и войти. Непрочитанное пробуется снова при следующей смене. Закрытый
 * экран обрывает запросы, и их итог никуда не пишется — ни сюда, ни в базу.
 */

import { useEffect, useReducer, useRef, useState } from 'react'
import { config } from '../app/config.ts'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import { CHOICE_KEY, choiceFrom, isMoney, isPicked, NO_CHOICE, withPick, type AskChoice } from '../ask/choice.ts'
import { packApp, wantedPath, type AskPack } from '../ask/pack.ts'
import { copyApp } from '../reading/copy.ts'
import { appOf } from '../reading/read.ts'
import type { AppState } from '../reading/refresh.ts'
import type { Period } from '../shared/core/dates.ts'
import { META_PATH } from '../shared/core/layout.ts'

export type AskRead = AskPack | { failed: string }

export type AskRow = {
  app: App
  picked: boolean
  /** С деньгами — снято само; почему, сказано под чипами. */
  money: boolean
  /** Нет — ещё читается; у снятого не читается вовсе. */
  read: AskRead | undefined
}

/** Прочитанное за время экрана. */
type Kept = {
  /** Текст файла по отпечатку. */
  texts: Map<string, string>
  /** `dbName` по id приложения. */
  names: Map<string, string | null>
  /** Итог по приложению и периоду. */
  reads: Map<string, AskRead>
}

const readKey = (app: App, period: Period) => `${app.id} ${app.dataRepo} ${period.from} ${period.to}`

export function useAskApps(
  apps: readonly App[] | null,
  token: string | null | undefined,
  period: Period,
  states: ReadonlyMap<string, AppState>,
): {
  rows: AskRow[]
  /** id самого «Учёта», если он вписан в «Семью»: среди `rows` его нет. */
  own: string[]
  reading: boolean
  pick: (id: string, on: boolean) => void
} {
  const [choice, setChoice] = useState<AskChoice | null>(null)
  const [kept] = useState<Kept>(() => ({ texts: new Map(), names: new Map(), reads: new Map() }))
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  // Чтение срезов идёт своим чередом и заново собирать записи не повод: берётся последнее известное.
  const seen = useRef(states)
  seen.current = states

  useEffect(() => {
    let alive = true
    db.settings.get(CHOICE_KEY).then(
      (value) => alive && setChoice(choiceFrom(value)),
      () => alive && setChoice(NO_CHOICE),
    )
    return () => {
      alive = false
    }
  }, [])

  const nameOf = (app: App) => (kept.names.has(app.id) ? kept.names.get(app.id) : seen.current.get(app.id)?.dbName)
  /** Сам «Учёт», вписанный в «Семью» (Р-37): в файл поехали бы все итоги и срезы целиком. */
  const isOwn = (app: App) => nameOf(app) === config.dbName

  const { from, to } = period
  const appsKey = JSON.stringify(apps?.map((app) => [app.id, app.dataRepo]))

  useEffect(() => {
    if (!token || !apps || !choice) return
    const stop = new AbortController()
    const get: typeof globalThis.fetch = (input, init) => fetch(input, { ...init, signal: stop.signal })
    const { texts, names, reads } = kept

    async function load(app: App, picks: AskChoice, secret: string) {
      const keep = (read: AskRead) => {
        reads.set(readKey(app, { from, to }), read)
        redraw()
      }
      // Чьи записи, ещё не известно — сначала только `meta.json`: деньги без спроса
      // не читаются, а сам «Учёт» — никогда, даже включённый когда-то руками (Р-62).
      if (nameOf(app) === undefined) {
        const meta = await copyApp(app, secret, get, { wanted: (path) => path === META_PATH, texts })
        if (stop.signal.aborted) return
        if ('failed' in meta) return keep({ failed: meta.failed })
        names.set(app.id, appOf(meta.files[0]?.text ?? ''))
        redraw()
      }
      if (isOwn(app) || !isPicked(picks, app.id, nameOf(app))) return

      const copy = await copyApp(app, secret, get, { wanted: (path) => wantedPath(path, { from, to }), texts })
      if (stop.signal.aborted) return
      if ('failed' in copy) return keep({ failed: copy.failed })
      const pack = packApp(copy.files, { from, to })
      if ('app' in pack) names.set(app.id, pack.app)
      keep(pack)
    }

    for (const app of apps) {
      const key = readKey(app, { from, to })
      const before = reads.get(key)
      if (before && !('failed' in before)) continue
      reads.delete(key)
      load(app, choice, token).catch((error: unknown) => {
        if (stop.signal.aborted) return
        reads.set(key, { failed: error instanceof Error ? error.message : 'неизвестная ошибка' })
        redraw()
      })
    }
    redraw()
    return () => stop.abort()
    // Список сравнивается по appsKey: новый массив с теми же репозиториями — не повод читать заново.
  }, [token, appsKey, choice, from, to, kept])

  const own = (apps ?? []).filter(isOwn).map((app) => app.id)
  const rows = (apps ?? []).filter((app) => !isOwn(app)).map((app): AskRow => {
    const name = nameOf(app)
    const picked = isPicked(choice ?? NO_CHOICE, app.id, name)
    return { app, picked, money: isMoney(name), read: picked ? kept.reads.get(readKey(app, period)) : undefined }
  })

  function pick(id: string, on: boolean) {
    const next = withPick(choice ?? NO_CHOICE, id, on)
    setChoice(next)
    // Не записалось — выбор действует до закрытия экрана.
    void db.settings.set(CHOICE_KEY, next).catch(() => {})
  }

  return { rows, own, reading: choice === null || rows.some((row) => row.picked && !row.read), pick }
}
