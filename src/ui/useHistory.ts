/**
 * Дочитывание прежних недель на «Как было» (Р-52): одно на приложение
 * за запуск. Прочитанное ложится в архив — ряд видит его сам, по событию базы.
 *
 * Ушёл с экрана — новые запросы не начинаются; вернулся — чтение продолжает
 * с того же места, спрошенное второй раз не спрашивается. Кончилось, пусть
 * и ошибкой, — до следующего запуска не повторяется, причина остаётся.
 * Другой токен — повод дочитать: прежняя причина о нём не говорит.
 */

import { useEffect, useState } from 'react'
import type { App } from '../app/model.ts'
import { readHistory, type Asked, type HistoryResult } from '../reading/history.ts'
import type { DateStr } from '../shared/core/dates.ts'

type Failed = Extract<HistoryResult, { kind: 'failed' }>

type Pass = {
  token: string
  asked: Asked
  /** Начатый заход: следующий ждёт его, чтобы запросы не удвоились. */
  running: Promise<void> | null
  ended: boolean
  failed: Failed | null
}

/** Живут, пока открыто приложение: ключ — приложение и его репозиторий. */
const passes = new Map<string, Pass>()

function passOf(key: string, token: string): Pass {
  const before = passes.get(key)
  if (before?.token === token) return before
  const pass: Pass = { token, asked: before?.asked ?? new Map(), running: before?.running ?? null, ended: false, failed: null }
  passes.set(key, pass)
  return pass
}

export type HistoryState = {
  /** Идёт ли чтение прямо сейчас. */
  reading: boolean
  /** Почему прочиталось не всё. */
  failed: Failed | null
}

const QUIET: HistoryState = { reading: false, failed: null }

export function useHistory(app: Pick<App, 'id' | 'dataRepo'> | undefined, token: string | null | undefined, day: DateStr): HistoryState {
  const [state, setState] = useState<HistoryState>(QUIET)
  const id = app?.id
  const dataRepo = app?.dataRepo

  useEffect(() => {
    setState(QUIET)
    if (id === undefined || dataRepo === undefined || !token) return
    let gone = false
    const pass = passOf(`${id} ${dataRepo}`, token)

    const read = async () => {
      const result = await readHistory({
        app: { id, dataRepo },
        token,
        today: day,
        asked: pass.asked,
        isGone: () => gone,
        onStart: () => {
          if (!gone) setState({ reading: true, failed: null })
        },
      })
      if (result.kind === 'left') return
      pass.ended = true
      pass.failed = result.kind === 'failed' ? result : null
    }

    void (async () => {
      await pass.running
      if (gone) return
      if (!pass.ended) await (pass.running = read())
      if (!gone) setState({ reading: false, failed: pass.failed })
    })()

    return () => {
      gone = true
    }
  }, [id, dataRepo, token, day])

  return state
}
