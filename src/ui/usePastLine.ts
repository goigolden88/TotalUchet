/**
 * Узлы прошлого на «Линии» (Р-55) — собранными, над маршрутами: «Назад»
 * с «Экрана периода» показывает ленту сразу, иначе прокрутке некуда вернуться.
 *
 * В памяти — узлы, а не архив: за год в нём сотни срезов на приложение.
 * Пересобираются, пока «Линия» открыта, один раз после прохода чтения или пачки
 * записей от синхронизации, а не на каждую запись `seen`. Прежние недели (Р-56)
 * — разом по приложению: пока его дочитывают, узлы держит `holdPast`.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { db } from '../app/core.ts'
import type { App } from '../app/model.ts'
import type { AppState } from '../reading/refresh.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { pastLine, type PastLine } from '../view/line.ts'
import { readArchive, SETTLE_MS } from './useArchive.ts'

/** Из чего собраны узлы: то же самое — собирать незачем. */
type Source = { apps: readonly App[]; day: DateStr; archive: number }

export function usePastLine(
  apps: readonly App[] | null,
  states: ReadonlyMap<string, AppState>,
  reading: number,
): { past: PastLine | null; openLine: () => () => void; holdPast: () => () => void } {
  const day = useToday()
  const [past, setPast] = useState<PastLine | null>(null)
  const [isOpen, setOpen] = useState(false)
  /** Растёт, когда архив пополнился и запись стихла. */
  const [archive, setArchive] = useState(0)
  const built = useRef<Source | null>(null)
  // Свежие значения — таймеру и сборке: сами по себе они не повод собирать заново.
  const latest = useRef({ states, reading })
  latest.current = { states, reading }

  /** Архив пополнился, а узлы ещё прежние. */
  const isStale = useRef(false)
  /** Сколько приложений сейчас дочитывают прежние недели. */
  const holds = useRef(0)

  const renew = useCallback(() => {
    if (!isStale.current) return
    isStale.current = false
    setArchive((count) => count + 1)
  }, [])

  // Запись стихла. Идёт чтение или дочитывание — узлы обновит их конец, ниже.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = db.onChange((event) => {
      if (event.store !== 'seen') return
      isStale.current = true
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (latest.current.reading === 0 && holds.current === 0) renew()
      }, SETTLE_MS)
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [renew])

  // Обычное чтение кончилось — узлы дочитывания не ждут, и начатое после него в них ещё не попало.
  const isReading = reading > 0
  useEffect(() => {
    if (!isReading) renew()
  }, [isReading, renew])

  const holdPast = useCallback(() => {
    holds.current++
    return () => {
      holds.current--
      if (latest.current.reading === 0) renew()
    }
  }, [renew])

  // Последние срезы ещё читаются из базы — узлы вышли бы пустыми.
  const isReady = apps !== null && apps.every((app) => states.has(app.id))

  useEffect(() => {
    if (!isOpen || !isReady || !apps) return
    const was = built.current
    if (was && was.apps === apps && was.day === day && was.archive === archive) return
    let alive = true
    void readArchive(apps.map((app) => app.id)).then((found) => {
      if (!alive) return
      built.current = { apps, day, archive }
      setPast(pastLine(apps, latest.current.states, found, day))
    })
    return () => {
      alive = false
    }
  }, [isOpen, isReady, apps, day, archive])

  const openLine = useCallback(() => {
    setOpen(true)
    return () => setOpen(false)
  }, [])

  return { past, openLine, holdPast }
}
