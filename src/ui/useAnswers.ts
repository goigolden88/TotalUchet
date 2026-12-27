/**
 * Итоги ИИ из базы, свежие сверху (Р-61), и что подставить в форму нового.
 * Приехавшее обменом и записанное соседним окном видно сразу: список
 * перечитывается по событию базы.
 */

import { useEffect, useState } from 'react'
import { db } from '../app/core.ts'
import type { Answer } from '../app/model.ts'
import { byFresh, LAST_KEY, lastFrom, type AskLast } from '../ask/answers.ts'

/** `null` — ещё читается. */
export function useAnswers(): Answer[] | null {
  const [answers, setAnswers] = useState<Answer[] | null>(null)

  useEffect(() => {
    let alive = true
    const load = () =>
      void db.getAll('answers').then((all) => {
        if (alive) setAnswers(byFresh(all))
      })
    load()
    const stop = db.onChange((event) => {
      if (event.store === 'answers') load()
    })
    return () => {
      alive = false
      stop()
    }
  }, [])

  return answers
}

/** Последний файл, отданный ИИ на этом устройстве: `null` — не отдавали, `undefined` — ещё читается. */
export function useAskLast(): AskLast | null | undefined {
  const [last, setLast] = useState<AskLast | null | undefined>(undefined)

  useEffect(() => {
    let alive = true
    db.settings.get(LAST_KEY).then(
      (value) => alive && setLast(lastFrom(value)),
      () => alive && setLast(null),
    )
    return () => {
      alive = false
    }
  }, [])

  return last
}

/** Файл отдан. Не записалось — форма ответа просто ничего не подставит. */
export function rememberAsk(last: AskLast): void {
  void db.settings.set(LAST_KEY, last).catch(() => {})
}
