/**
 * Дочитывание прежних недель на «Как было» (Р-52): одно приложение, раз
 * за запуск и день, проход общий с «Линией» (`reading/historyQueue.ts`).
 * Прочитанное ложится в архив — ряд видит его сам, по событию базы.
 *
 * Кончилось, пусть и ошибкой, — «Как было» его не повторяет, причина остаётся.
 */

import { useEffect, useState } from 'react'
import type { App } from '../app/model.ts'
import type { HistoryResult } from '../reading/history.ts'
import { readPass } from '../reading/historyQueue.ts'
import type { DateStr } from '../shared/core/dates.ts'

export type HistoryState = {
  /** Идёт ли чтение прямо сейчас. */
  reading: boolean
  /** Почему прочиталось не всё. */
  failed: Extract<HistoryResult, { kind: 'failed' }> | null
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
    void readPass({
      app: { id, dataRepo },
      token,
      today: day,
      isGone: () => gone,
      onStart: () => {
        if (!gone) setState({ reading: true, failed: null })
      },
    }).then((result) => {
      if (!gone) setState({ reading: false, failed: result.kind === 'failed' ? result : null })
    })
    return () => {
      gone = true
    }
  }, [id, dataRepo, token, day])

  return state
}
