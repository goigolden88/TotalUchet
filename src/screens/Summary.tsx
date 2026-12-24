import { Fragment, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { App } from '../app/model.ts'
import { askHref, spanLabel } from '../ask/span.ts'
import { CHANGES } from '../changes.ts'
import { brief, isCalm, stateLine, type AppState } from '../reading/refresh.ts'
import { formatDateLong, formatPeriod } from '../shared/core/dates.ts'
import type { Grain, NameList, Summary as Slice } from '../shared/core/summary.ts'
import { WhatsNew } from '../shared/screens/WhatsNew.tsx'
import { Fold } from '../shared/ui/Fold.tsx'
import { useWhatsNew } from '../shared/screens/useWhatsNew.ts'
import { useToday } from '../shared/ui/useToday.ts'
import { useBase } from '../ui/useBase.ts'
import { useArchiveLabels, useBundles } from '../ui/useBundles.ts'
import { foldSummary, useReadOnOpen } from '../ui/reading.tsx'
import { useTitle } from '../ui/useTitle.ts'
import { calls, callsBrief, noCallsText, STALE_TITLE, staleBrief, type CallItem } from '../view/attention.ts'
import { splitRows, type Block, type BlockRow } from '../view/block.ts'
import { ASLEEP_TITLE, divide, EMPTY_TITLE, nothingLiveText, placedName, unreadApps, type Placed } from '../view/division.ts'
import { pastHref } from '../view/past.ts'
import { choiceFrom, CHOICES, screenPeriod } from '../view/periods.ts'
import { BundleBlock } from './Bundles.tsx'
import { Head } from './Head.tsx'
import { NoToken } from './NoToken.tsx'
import { FAMILY_TAB } from './tabs.ts'

/**
 * «Сводка» — главный экран (Р-04, Р-06). Сверху «Зовут», ниже — отрезок
 * переключателем, связки (Р-19) и приложения: живые — блоками, пустые
 * и спящие — одним свёрнутым блоком на группу (Р-45). Показывает, а не досчитывает
 * (Я-15): строки — в порядке хозяина, значение — одно за раз. У строки серии —
 * полоса под ней, на её месте (Р-35).
 *
 * «Зовут» и блоки приложений сворачиваются; у свёрнутого — итог рядом
 * с заголовком. Пункты давних срезов — отдельно, в «Давно не проверялось» (Р-42).
 *
 * Чтение — общее с «Семьёй» (Р-13): сразу — последние увиденные срезы
 * из архива; затем каждое приложение читается само по себе, ошибка одного
 * не трогает остальных (Р-05). Читается при открытии, при возвращении
 * в приложение (Р-40) и кнопкой «Обновить», в фоне — нет.
 */
export function Summary() {
  const title = useTitle()
  const day = useToday()
  const base = useBase()
  const whatsNew = useWhatsNew(base, CHANGES)
  const { apps, token, states, reading, refresh } = useReadOnOpen()
  const bundles = useBundles()
  const archive = useArchiveLabels(bundles)

  // Отрезок — в адресе: «Назад» с «Как было» возвращает к тому же (Р-51).
  const [params, setParams] = useSearchParams()
  const choice = choiceFrom(params.get('period'))

  const screen = screenPeriod(choice, day)
  const latest = useMemo(() => {
    const map = new Map<string, Slice>()
    for (const [app, state] of states) if (state.seen) map.set(app, state.seen.summary)
    return map
  }, [states])
  const calling = apps ? calls(apps, latest, day) : null
  const division = divide(apps ?? [], latest, screen)
  // Чей-то первый срез ещё читается — «ничего нет» сказать рано.
  const unread = reading > 0 && division.unseen.length > 0 ? null : unreadApps(division.unseen, states, token === null)
  const nothingLive = unread ? nothingLiveText(division, unread) : ''

  return (
    <>
      <Head title={title}>
        <p className="muted">{formatDateLong(day)}</p>
      </Head>

      {whatsNew.show.length > 0 && <WhatsNew changes={whatsNew.show} onDone={whatsNew.dismiss} />}

      {token === null && <NoToken />}

      {apps?.length === 0 && (
        <section className="block">
          <p className="stub">
            Приложений пока нет. Добавь их во вкладке <Link to={FAMILY_TAB.to}>«{FAMILY_TAB.name}»</Link> — здесь
            появятся их неделя и месяц, как их посчитали сами приложения, и кто из них зовёт.
          </p>
        </section>
      )}


      {token && apps && apps.length > 0 && (
        <div className="row refresh">
          <button type="button" className="btn" onClick={refresh} disabled={reading > 0}>
            {reading > 0 ? 'Читаю…' : 'Обновить'}
          </button>
        </div>
      )}

      {token && apps && apps.length > 0 && (
        <Fold id="summary:ask" title="Спросить ИИ">
          <p className="muted">Записи приложений за период — одним файлом вместе с вопросом.</p>
          <div className="row row--wrap">
            <Link className="btn" to={askHref('year')}>
              {spanLabel('year', day)}
            </Link>
            <Link className="btn" to={askHref('quarter')}>
              За {spanLabel('quarter', day)}
            </Link>
          </div>
        </Fold>
      )}

      {calling?.anySeen && (
        <Fold id="summary:calls" title="Зовут" summary={callsBrief(calling)}>
          {calling.groups.length === 0 ? (
            <p className="muted">{noCallsText(calling)}</p>
          ) : (
            calling.groups.map((group) => (
              <div key={group.app.id} className="calls__app">
                <h3 className="unit__name">{group.app.name}</h3>
                <CallItems items={group.items} />
              </div>
            ))
          )}
          {calling.stale.length > 0 && (
            <div className="calls__stale">
              <Fold id="summary:calls:stale" title={STALE_TITLE} summary={staleBrief(calling.stale)} sub>
                {calling.stale.map((group) => (
                  <div key={group.app.id} className="calls__app">
                    <h4 className="unit__name">
                      {group.app.name} · посчитано {group.computedOn}
                    </h4>
                    <CallItems items={group.items} />
                  </div>
                ))}
              </Fold>
            </div>
          )}
        </Fold>
      )}

      {apps && apps.length > 0 && (
        <>
          <div className="switch" role="group" aria-label="Отрезок">
            {CHOICES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={item.id === choice ? 'switch__btn switch__btn--on' : 'switch__btn'}
                aria-pressed={item.id === choice}
                onClick={() => setParams({ period: item.id }, { replace: true })}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="muted period">{formatPeriod(screen)}</p>

          {bundles?.map((bundle) => (
            <BundleBlock key={bundle.id} bundle={bundle} screen={screen} apps={apps} states={states} archive={archive} />
          ))}

          {nothingLive && <p className="muted period">{nothingLive}</p>}
          {division.live.map(({ app, block, beside }) => (
            <AppBlock key={app.id} app={app} state={states.get(app.id)} block={block} grain={screen.grain} beside={beside} />
          ))}
          {division.unseen.map((app) => (
            <AppBlock key={app.id} app={app} state={states.get(app.id)} block={null} grain={screen.grain} />
          ))}
          <QuietGroup id="summary:empty" title={EMPTY_TITLE} placed={division.empty} states={states} grain={screen.grain} />
          <QuietGroup id="summary:asleep" title={ASLEEP_TITLE} placed={division.asleep} states={states} grain={screen.grain} />
        </>
      )}
    </>
  )
}

/** Пункты одного приложения — одним видом у свежего среза и у давнего (Р-42). */
function CallItems({ items }: { items: readonly CallItem[] }) {
  return (
    <ul className="plain">
      {items.map((item) => (
        <li key={item.key} className="call">
          <div className="call__head">
            <span>
              {item.label}
              {item.count && <strong> · {item.count}</strong>}
              <span className="muted"> · {item.day}</span>
            </span>
            <a href={item.href} target="_blank" rel="noopener">
              открыть
            </a>
          </div>
          <div className="basis">{item.basis}</div>
        </li>
      ))}
    </ul>
  )
}

/**
 * Пустые или спящие приложения (Р-45) — одним свёрнутым блоком: у заголовка
 * имена, внутри — прежние блоки целиком. Чей срез не прочитался, видно
 * и у свёрнутого: причина — в блоке приложения.
 */
function QuietGroup({
  id,
  title,
  placed,
  states,
  grain,
}: {
  id: string
  title: string
  placed: readonly Placed[]
  states: ReadonlyMap<string, AppState>
  grain: Grain
}) {
  if (placed.length === 0) return null
  const names = placed.map((each, index) => {
    const said = brief(states.get(each.app.id))
    return (
      <Fragment key={each.app.id}>
        {index > 0 && ', '}
        {placedName(each)}
        {said?.error && <span className="error"> ({said.text})</span>}
      </Fragment>
    )
  })
  return (
    <Fold id={id} title={title} summary={names} folded>
      {placed.map(({ app, block }) => (
        <AppBlock key={app.id} app={app} state={states.get(app.id)} block={block} grain={grain} grouped />
      ))}
    </Fold>
  )
}

/**
 * Блок приложения: свежесть, состояние чтения, отрезок, строки и списки хозяина.
 * Среза ещё не видели — `block` пуст. `beside` — дни болезни от другого
 * приложения, над строками (Р-47). `grouped` — внутри группы пустых или
 * спящих: подгруппой, и строки там все на своих местах.
 */
function AppBlock({
  app,
  state,
  block,
  grain,
  beside = '',
  grouped = false,
}: {
  app: App
  state: AppState | undefined
  block: Block | null
  grain: Grain
  beside?: string
  grouped?: boolean
}) {
  const line = state ? stateLine(state) : ''
  const body = block?.body
  const { shown, rest } =
    body?.kind !== 'rows' ? { shown: [], rest: null } : grouped ? { shown: body.rows, rest: null } : splitRows(body.rows)
  return (
    <Fold id={`summary:app:${app.id}`} title={app.name} summary={foldSummary(state)} sub={grouped}>
      {block && <p className="muted">{block.freshness}</p>}
      {line && <p className={state && isCalm(state) ? 'muted' : 'error'}>{line}</p>}
      {!state && <p className="muted">…</p>}

      {body?.kind === 'missing' && <p className="muted">{body.text}</p>}
      {body && body.kind !== 'missing' && (
        <>
          {body.going && <p className="muted">{body.going}</p>}
          {beside && <p className="muted">{beside}</p>}
          {body.kind === 'unknown' ? (
            <p className="muted">{body.text}</p>
          ) : (
            <Rows rows={shown} app={app.id} grain={grain} />
          )}
          {rest && (
            <Fold id={`summary:app:${app.id}:rest`} title={rest.title} folded sub>
              <Rows rows={rest.rows} app={app.id} grain={grain} />
            </Fold>
          )}
        </>
      )}
      {block && block.lists.length > 0 && <NameLists lists={block.lists} />}
    </Fold>
  )
}

/**
 * Строки хозяина: подпись и значение, под значением — прошлый отрезок (Р-45),
 * полоса, основание. Строка целиком — ссылка на её же ряд, «Как было» (Р-51).
 */
function Rows({ rows, app, grain }: { rows: readonly BlockRow[]; app: string; grain: Grain }) {
  return (
    <ul className="plain metrics">
      {rows.map((row) => (
        <li key={row.key} className="metric metric--open">
          <Link className="metric__link" to={pastHref(app, grain, row.key)}>
            <div className="metric__row">
              <span>{row.label}</span>
              <span className={row.value.muted ? 'metric__value muted' : 'metric__value'}>{row.value.text}</span>
            </div>
            {row.past && <div className="metric__past">{row.past}</div>}
            {row.bar !== null && (
              <div className="bar" aria-hidden="true">
                <div className="bar__fill" style={{ width: `${row.bar * 100}%` }} />
              </div>
            )}
            <div className="basis">{row.basis}</div>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/**
 * Списки названий после строк (Р-31): подпись, названия столбиком в порядке
 * хозяина, основание мелко. Пустой список — подпись и основание.
 */
function NameLists({ lists }: { lists: readonly NameList[] }) {
  return (
    <ul className="plain metrics">
      {lists.map((list) => (
        <li key={list.key} className="metric">
          <div>{list.label}</div>
          {list.names.length > 0 && (
            <ul className="plain names">
              {list.names.map((name, index) => (
                <li key={index}>{name}</li>
              ))}
            </ul>
          )}
          <div className="basis">{list.basis}</div>
        </li>
      ))}
    </ul>
  )
}
