import { useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import type { App } from '../app/model.ts'
import { ANSWERS_PATH, askHref, spanLabel } from '../ask/span.ts'
import { CHANGES } from '../changes.ts'
import { missedText, type Missed } from '../reading/historyQueue.ts'
import { isCalm, stateLine, type AppState } from '../reading/refresh.ts'
import type { DateStr } from '../shared/core/dates.ts'
import { WhatsNew } from '../shared/screens/WhatsNew.tsx'
import { useWhatsNew } from '../shared/screens/useWhatsNew.ts'
import { Fold } from '../shared/ui/Fold.tsx'
import { useToday } from '../shared/ui/useToday.ts'
import { KeepPlace } from '../ui/KeepPlace.tsx'
import { useReadOnOpen } from '../ui/reading.tsx'
import { useBase } from '../ui/useBase.ts'
import { useFamilyHistory } from '../ui/useFamilyHistory.ts'
import { usePlace } from '../ui/usePlace.ts'
import { useTitle } from '../ui/useTitle.ts'
import { calls, callsBrief, noCallsText, STALE_TITLE, staleBrief, type CallItem, type Calls } from '../view/attention.ts'
import { errorGroups } from '../view/errors.ts'
import { dayWords, NO_PLANS, plansAhead, type PastLine, type PastNode, type PlanNode, type PlansAhead, type RestRow } from '../view/line.ts'
import { latestOf, unreadNow } from '../view/picture.ts'
import { NoApps } from './Blocks.tsx'
import { Errors } from './Errors.tsx'
import { Head } from './Head.tsx'
import { HistoryNote } from './HistoryNote.tsx'
import { NoToken } from './NoToken.tsx'

/**
 * «Линия» — главный экран (Р-55): одна ось на всю семью, свежее сверху.
 * Планы приложений — дальние выше, ближайшие у черты; «Сейчас» с «Зовут»;
 * ниже — прошлые недели и месяцы, узел открывает «Экран периода». Что стоит
 * в узлах, решает `view/line.ts`; узлы прошлого собраны выше маршрутов
 * (`usePastLine`). Сама лента никуда не прокручивается. Недели, которых нет
 * в архиве, дочитываются из истории, пока экран открыт (`useFamilyHistory`,
 * Р-56); пополнилась лента — место человека сохраняет `KeepPlace`. Ошибки
 * приложений — под непрочитанными, только когда они есть (Р-58).
 *
 * Чтение — общее с «Семьёй» (Р-13): сразу — последние увиденные срезы из
 * архива; затем каждое приложение читается само по себе, ошибка одного
 * не трогает остальных (Р-05). Читается при открытии, при возвращении
 * в приложение (Р-40) и кнопкой «Обновить», в фоне — нет.
 */
export function Line() {
  const title = useTitle()
  const day = useToday()
  const base = useBase()
  const whatsNew = useWhatsNew(base, CHANGES)
  const family = useReadOnOpen()
  const { apps, token, states, reading, refresh, past, openLine, hiddenErrors, hideErrors } = family
  const history = useFamilyHistory(family, day)
  const latest = useMemo(() => latestOf(states), [states])
  const ahead = useMemo(() => (apps ? plansAhead(apps, latest, day) : null), [apps, latest, day])
  // `day` — за полночь часть ошибок становится давней.
  const errors = useMemo(() => (apps && hiddenErrors ? errorGroups(apps, states, hiddenErrors, Date.now()) : []), [apps, states, hiddenErrors, day])

  useEffect(openLine, [openLine])

  // Последние срезы читаются из базы разом: до них лента появлялась бы по частям и прыгала.
  const isReady = apps !== null && apps.every((app) => states.has(app.id))
  const isAnySeen = latest.size > 0
  usePlace(isReady && (past !== null || !isAnySeen))

  return (
    <KeepPlace className="line-view" of={[past, history, errors]}>
      <Head title={title} />

      {whatsNew.show.length > 0 && <WhatsNew changes={whatsNew.show} onDone={whatsNew.dismiss} />}

      {token === null && <NoToken />}

      {apps?.length === 0 && <NoApps />}

      {isReady && apps.length > 0 && (
        <>
          {ahead && <Ahead ahead={ahead} />}

          <section aria-labelledby="line-now">
            <div className="line__now">
              <h2 id="line-now">
                Сейчас · <time dateTime={day}>{dayWords(day)}</time>
              </h2>
              {token && (
                <div className="refresh">
                  <button type="button" className="btn" onClick={refresh} disabled={reading > 0}>
                    {reading > 0 ? 'Читаю…' : 'Обновить'}
                  </button>
                </div>
              )}
            </div>
            <Calling calling={calls(apps, latest, day, unreadNow(apps, states, { reading, noToken: token === null }))} />
            <Unread apps={apps} states={states} day={day} />
            <Errors groups={errors} onHide={hideErrors} />
            {token && <AskAi day={day} />}
          </section>

          {(!isAnySeen || past) && (
            <section className="line__pasts" aria-labelledby="line-past">
              <h2 id="line-past">Прошлое</h2>
              <HistoryNote reading={history.reading} failed={failedNote(history.missed)} />
              {isAnySeen && past ? <PastNodes past={past} /> : <p className="muted">Прошлое появится, когда срезы прочитаются.</p>}
            </section>
          )}
        </>
      )}
    </KeepPlace>
  )
}

function failedNote(missed: readonly Missed[]) {
  if (missed.length === 0) return null
  return { text: missedText(missed), isOffline: missed.every(({ failure }) => failure === 'offline') }
}

// ─── Впереди ───────────────────────────────────────────────────────────────

/** Планы: остальные — одной свёрнутой строкой сверху, ближайшие — у черты. */
function Ahead({ ahead: { near, far, rest } }: { ahead: PlansAhead }) {
  const isNone = near.length === 0 && rest.length === 0
  return (
    <section className="line__ahead" aria-labelledby="line-ahead">
      <h2 id="line-ahead">Впереди</h2>
      {isNone && <p className="muted">{NO_PLANS}</p>}
      {far ? (
        <Fold id="line:far" title={far.title} folded sub>
          {far.months.map(({ month, name, nodes }) => (
            <div key={month}>
              <h4 className="unit__name">{name}</h4>
              <PlanNodes nodes={nodes} />
            </div>
          ))}
          <Rest rest={rest} />
        </Fold>
      ) : (
        <Rest rest={rest} />
      )}
      {near.length > 0 && <PlanNodes nodes={near} />}
    </section>
  )
}

function Rest({ rest }: { rest: readonly RestRow[] }) {
  if (rest.length === 0) return null
  return (
    <ul className="line__rest muted">
      {rest.map(({ id, text, stale }) => (
        <li key={id}>
          {text}
          {stale && ` · ${stale}`}
        </li>
      ))}
    </ul>
  )
}

/** Строка — ссылка в приложение, новой вкладкой, как «открыть» у «Зовут» (Р-14). */
function PlanNodes({ nodes }: { nodes: readonly PlanNode[] }) {
  return (
    <ol className="line">
      {nodes.map(({ when, caption, rows }) => (
        <li key={when} className="line__node">
          <Rail />
          <div className="line__body">
            <time className="line__when" dateTime={when}>
              {caption}
            </time>
            <ul className="line__rows">
              {rows.map((row) => (
                <li key={row.id}>
                  <a className="line__plan" href={row.href} target="_blank" rel="noopener">
                    <span className="line__app">{row.app}</span>
                    <span className="line__name">{row.name}</span>
                    {row.stale && <span className="line__note">{row.stale}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </li>
      ))}
    </ol>
  )
}

/** Черта оси и точка узла — только для глаз: порядок понятен и без них. */
function Rail() {
  return <span className="line__rail" aria-hidden="true" />
}

// ─── Сейчас ────────────────────────────────────────────────────────────────

/** «Зовут» (Р-06): свежие пункты; давние — отдельно, в «Давно не проверялось» (Р-42). */
function Calling({ calling }: { calling: Calls }) {
  if (!calling.anySeen) return null
  return (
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

/** Кого не прочитали и почему — видно всегда, не под сворачиванием: блоков приложений здесь нет. */
function Unread({ apps, states, day }: { apps: readonly App[]; states: ReadonlyMap<string, AppState>; day: DateStr }) {
  const lines = apps.flatMap((app) => {
    const state = states.get(app.id)
    const text = state ? stateLine(state, day) : ''
    return state && text ? [{ id: app.id, text: `${app.name} — ${text}`, isError: !isCalm(state) }] : []
  })
  if (lines.length === 0) return null
  return (
    <ul className="plain line__unread">
      {lines.map(({ id, text, isError }) => (
        <li key={id} className={isError ? 'error' : 'muted'}>
          {text}
        </li>
      ))}
    </ul>
  )
}

function AskAi({ day }: { day: DateStr }) {
  return (
    <Fold id="summary:ask" title="Спросить ИИ" folded>
      <p className="muted">Записи приложений за период — одним файлом вместе с вопросом.</p>
      <div className="row row--wrap">
        <Link className="btn" to={askHref('year')}>
          {spanLabel('year', day)}
        </Link>
        <Link className="btn" to={askHref('quarter')}>
          За {spanLabel('quarter', day)}
        </Link>
        <Link className="btn" to={ANSWERS_PATH}>
          Итоги ИИ
        </Link>
      </div>
    </Fold>
  )
}

// ─── Прошлое ───────────────────────────────────────────────────────────────

/** Свёрнутость «По неделям» — по номеру месяца назад, а не по дате: иначе настройки растут без конца. */
function PastNodes({ past: { nodes, earlier } }: { past: PastLine }) {
  return (
    <>
      <ol className="line">
        {nodes.map((node) => (
          <li key={node.key} className="line__node">
            <Rail />
            <div className="line__body">
              <Node node={node} />
              {node.weeks.length > 0 && (
                <Fold id={`line:weeks:${node.back}`} title="По неделям" folded sub>
                  <ol className="line">
                    {node.weeks.map((week) => (
                      <li key={week.key} className="line__node">
                        <Rail />
                        <div className="line__body">
                          <Node node={week} />
                        </div>
                      </li>
                    ))}
                  </ol>
                </Fold>
              )}
            </div>
          </li>
        ))}
      </ol>
      {earlier && (
        <Link className="btn" to={earlier.href}>
          Раньше: {earlier.name}
        </Link>
      )}
    </>
  )
}

/**
 * Неделя или месяц: ссылка на «Экран периода» растянута на весь узел стилем,
 * а строки лежат рядом с ней — чтение с экрана не теряет их за именем ссылки.
 */
function Node({ node }: { node: PastNode }) {
  return (
    <div className="line__past">
      <Link className="line__link" to={node.href} aria-label={node.name}>
        <time dateTime={node.day}>{node.title}</time>
        {node.dates && <span className="line__dates">{node.dates}</span>}
      </Link>
      {node.rows.length > 0 && (
        <ul className="line__rows">
          {node.rows.map((row) => (
            <li key={row.id} className="line__row">
              <div className="line__app">
                {row.app}
                {row.note && ` · ${row.note}`}
              </div>
              <div>
                {row.label} <strong>{row.value}</strong>
                {row.more > 0 && <span className="muted"> и ещё {row.more}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {node.quiet.map((text) => (
        <p key={text} className="line__quiet">
          {text}
        </p>
      ))}
    </div>
  )
}
