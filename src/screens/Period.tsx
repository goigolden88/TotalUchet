import { useEffect, useMemo } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useToday } from '../shared/ui/useToday.ts'
import { useReading } from '../ui/reading.tsx'
import { useArchive } from '../ui/useArchive.ts'
import { useArchiveLabels, useBundles } from '../ui/useBundles.ts'
import { usePlace } from '../ui/usePlace.ts'
import { earliest } from '../view/archive.ts'
import { NO_SLICES } from '../view/division.ts'
import { firstPastHref, PAST_PATH } from '../view/past.ts'
import { neighbours, PERIOD_TITLE, periodFrom, periodName, periodTitle, type ScreenPeriod } from '../view/periods.ts'
import { pictureOn } from '../view/picture.ts'
import { NoApps, PeriodBlocks } from './Blocks.tsx'
import { NoToken } from './NoToken.tsx'
import { LINE_TAB } from './tabs.ts'

/** Ряд «Как было», с которого пришли, — в записи истории: переживает «Раньше» и «Позже». */
export type FromPast = { past: string }

function pastFrom(state: unknown): string | null {
  const past = (state as Partial<FromPast> | null)?.past
  return typeof past === 'string' && past.startsWith(`${PAST_PATH}?`) ? past : null
}

/**
 * «Экран периода» (Р-54): связки и блоки приложений за любую неделю или месяц
 * архива; сюда ведут узлы «Линии» (Р-55) и ряд «Как было». Нынешний отрезок —
 * по последним срезам, с состоянием чтения, старый — у каждого приложения
 * из самого позднего среза, где он есть. Отрезок — в адресе; шаг заменяет
 * запись истории: «Назад» возвращает туда, откуда пришли.
 */
export function Period() {
  const day = useToday()
  const { apps, token, states, reading, readOnce } = useReading()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const archive = useArchive(apps)
  const bundles = useBundles()
  const labels = useArchiveLabels(bundles)

  const grain = params.get('grain')
  const from = params.get('from')
  const screen = useMemo(() => periodFrom(grain, from, day), [grain, from, day])
  const noToken = token === null
  const picture = useMemo(
    () => (screen && apps && archive ? pictureOn(apps, states, archive, screen, { reading, noToken }) : null),
    [screen, apps, archive, states, reading, noToken],
  )

  usePlace(!screen || (picture !== null && bundles !== null))

  const isLost = screen === null
  useEffect(() => {
    if (!isLost) readOnce()
  }, [isLost, readOnce])

  if (!screen) {
    return (
      <div className="period-view">
        <header className="screen-head">
          <h1>{PERIOD_TITLE}</h1>
        </header>
        <p className="stub">
          Такого отрезка нет: ссылка старая или с ошибкой. Вернись на вкладку{' '}
          <Link to={LINE_TAB.to}>«{LINE_TAB.name}»</Link>.
        </p>
      </div>
    )
  }

  if (!apps || !archive || !picture || !bundles) return null

  const { earlier, later } = neighbours(screen, earliest([...archive.values()].flat(), screen.grain))
  const go = (to: ScreenPeriod) => setParams({ grain: to.grain, from: to.from }, { replace: true, state: location.state })
  const past = pastFrom(location.state) ?? firstPastHref(apps, archive, screen.grain)

  return (
    <div className="period-view">
      <header className="screen-head">
        <h1>{periodTitle(screen)}</h1>
        {apps.length > 0 && (earlier || later) && (
          <div className="steps">
            {earlier && (
              <button type="button" className="btn" aria-label={`Раньше: ${periodName(earlier)}`} onClick={() => go(earlier)}>
                ‹ Раньше
              </button>
            )}
            {later && (
              <button type="button" className="btn steps__later" aria-label={`Позже: ${periodName(later)}`} onClick={() => go(later)}>
                Позже ›
              </button>
            )}
          </div>
        )}
      </header>

      {noToken && picture.kind === 'now' && <NoToken />}
      {apps.length === 0 && <NoApps />}

      {picture.kind === 'none' ? (
        <>
          <p className="muted period">{NO_SLICES}</p>
          {past && (
            <>
              <p className="muted">
                Пропущенные недели дочитывают вкладка «{LINE_TAB.name}» — раз в день, у всех приложений — и «Как было» — у
                того, чья строка открыта.
              </p>
              <Link className="btn" to={past}>
                Как было
              </Link>
            </>
          )}
        </>
      ) : (
        apps.length > 0 && <PeriodBlocks picture={picture} screen={screen} apps={apps} bundles={bundles} labels={labels} />
      )}
    </div>
  )
}
