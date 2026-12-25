/**
 * Место в ленте, когда она пополняется сама (Р-56): недели приходят и выше
 * того, что человек читает. Перед обновлением запоминается, где стоит видимое,
 * после — окно сдвигается на столько, на сколько оно уехало. Chrome делает
 * это сам, Safari — нет.
 *
 * Только когда сменилось `of`: прочие перерисовки, и «Назад» среди них,
 * прокруткой не трогаются — там место возвращают `usePlace` и сам браузер.
 *
 * Классом: положение перед самой правкой страницы хукам React не даёт.
 */

import { Component, createRef, type ReactNode } from 'react'

type Props = {
  className: string
  /** То, что пополняется само. */
  of: readonly unknown[]
  children: ReactNode
}

type Spot = { element: Element; top: number }

export class KeepPlace extends Component<Props> {
  private readonly root = createRef<HTMLDivElement>()

  /** Видимые заголовки и узлы сверху вниз; следующие — на случай, если первый уберут. */
  override getSnapshotBeforeUpdate(before: Props): Spot[] {
    if (before.of.every((each, index) => each === this.props.of[index])) return []
    // Лента с начала — держать нечего: новое сверху и должно быть видно.
    if (!this.root.current || window.scrollY === 0) return []
    return [...this.root.current.querySelectorAll('h2, .line__node')].flatMap((element) => {
      const { top, height } = element.getBoundingClientRect()
      return height > 0 && top >= 0 && top < window.innerHeight ? [{ element, top }] : []
    })
  }

  override componentDidUpdate(_props: Props, _state: unknown, spots: Spot[]): void {
    const kept = spots.find(({ element }) => element.isConnected)
    if (!kept) return
    const shift = kept.element.getBoundingClientRect().top - kept.top
    if (Math.abs(shift) >= 1) window.scrollBy(0, shift)
  }

  override render(): ReactNode {
    return (
      <div className={this.props.className} ref={this.root}>
        {this.props.children}
      </div>
    )
  }
}
