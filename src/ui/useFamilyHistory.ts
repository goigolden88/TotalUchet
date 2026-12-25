/**
 * Дочитывание прежних недель всей семьи, пока открыта «Линия» (Р-56). Кого
 * и в каком порядке, решает `reading/historyQueue.ts`; здесь — когда: после
 * каждого обычного чтения, начатого при этом открытии. Началось новое обычное
 * чтение или человек ушёл — очередь останавливается, дальше — с того же места.
 */

import { useEffect, useRef, useState } from 'react'
import { isReached } from '../reading/again.ts'
import { readFamilyHistory, type Missed } from '../reading/historyQueue.ts'
import type { DateStr } from '../shared/core/dates.ts'
import type { Reading } from './reading.tsx'

export type FamilyHistory = {
  /** Идёт ли дочитывание; обычное чтение его только прерывает. */
  reading: boolean
  /** Кого не дочитали и почему. */
  missed: readonly Missed[]
}

const QUIET: FamilyHistory = { reading: false, missed: [] }

export function useFamilyHistory(family: Reading, day: DateStr): FamilyHistory {
  const [state, setState] = useState<FamilyHistory>(QUIET)
  const { apps, token, holdPast } = family
  const isBusy = family.reading > 0
  /** Обычное чтение этого открытия уже было: до него срезы — ещё прошлого раза. */
  const wasBusy = useRef(false)
  const latest = useRef(family)
  latest.current = family
  const key = apps?.map((app) => `${app.id}:${app.dataRepo}`).join('|')

  useEffect(() => {
    if (!token) setState(QUIET)
  }, [token])

  useEffect(() => {
    if (isBusy) {
      wasBusy.current = true
      return
    }
    const { apps, states } = latest.current
    if (!wasBusy.current || !token || !apps) return
    wasBusy.current = false

    let gone = false
    void readFamilyHistory({
      apps,
      token,
      today: day,
      isReached: (app) => isReached(states.get(app.id)?.status),
      isGone: () => gone,
      onApp: holdPast,
      onStart: () => {
        if (!gone) setState({ reading: true, missed: [] })
      },
    }).then((missed) => {
      if (!gone && missed) setState({ reading: false, missed })
    })
    return () => {
      gone = true
    }
    // Список сравнивается по ключу: переименовали приложение — не повод начинать заново.
  }, [key, token, day, isBusy, holdPast])

  return state
}
