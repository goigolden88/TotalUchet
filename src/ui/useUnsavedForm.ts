import { useEffect, type RefObject } from 'react'
import { askToLeave } from '../shared/ui/leave.ts'
import { useUnsaved } from '../shared/ui/useUnsaved.ts'

/**
 * Форма, которую может закрыть соседняя (Р-57): о несохранённом она говорит
 * и ядру (Я-64), и экрану, что её открыл. Одного ядра мало — оно смотрит на все
 * формы сразу, а на «Семье» их бывает две: приложение и связка.
 */
export function useUnsavedForm(dirty: boolean, typed: RefObject<boolean>): void {
  useUnsaved(dirty)
  useEffect(() => {
    typed.current = dirty
    return () => {
      typed.current = false
    }
  }, [dirty, typed])
}

/** Открыть соседнюю форму вместо этой: набрана именно эта — сначала спросить. */
export function replaceForm(typed: RefObject<boolean>, open: () => void): void {
  if (typed.current) askToLeave(open)
  else open()
}
