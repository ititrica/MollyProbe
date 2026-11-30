import { useId, useLayoutEffect, useRef } from 'react';

type Pill = {x: number; width: number; opacity: number};
type Frame = {selected: Pill; hover: Pill; blur: number};
const empty: Pill = {x: 0, width: 0, opacity: 0};
const mix = (from: Pill, to: Pill, progress: number): Pill => ({
  x: from.x + (to.x - from.x) * progress,
  width: from.width + (to.width - from.width) * progress,
  opacity: from.opacity + (to.opacity - from.opacity) * progress,
});

/** Only the background shapes enter the liquid filter; labels and focus rings
 * stay crisp. The bridge disappears at rest so adjacent tabs remain distinct. */
export default function NavigationHighlight({current}: {current: string}) {
  const id = 'navigation-liquid-' + useId().replace(/:/g, '');
  const layer = useRef<HTMLLIElement>(null);
  const selected = useRef<SVGRectElement>(null);
  const hover = useRef<SVGRectElement>(null);
  const blur = useRef<SVGFEGaussianBlurElement>(null);
  const rendered = useRef<Frame | undefined>(undefined);

  useLayoutEffect(() => {
    const host = layer.current?.parentElement;
    if (!host || !selected.current || !hover.current || !blur.current) return;
    const links = [...host.querySelectorAll<HTMLElement>('[data-slot="navigation-menu-link"]')];
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let pointed = links.find(link => link.matches(':hover')) ?? null;
    let focused = links.find(link => link.matches(':focus-visible')) ?? null;
    let targetKey = '';

    function box(link: HTMLElement | null): Pill {
      if (!link) return {...empty};
      const bounds = link.getBoundingClientRect(), origin = host!.getBoundingClientRect();
      return {x: bounds.left - origin.left + host!.scrollLeft, width: bounds.width, opacity: 1};
    }
    function paint(next: Frame) {
      rendered.current = next;
      for (const [node, pill] of [[selected.current!, next.selected], [hover.current!, next.hover]] as const) {
        node.setAttribute('x', String(pill.x));
        node.setAttribute('width', String(Math.max(0, pill.width)));
        node.setAttribute('opacity', String(pill.opacity));
      }
      const height = 32 - next.blur * .7;
      hover.current!.setAttribute('height', String(height));
      hover.current!.setAttribute('y', String(18 - height / 2));
      hover.current!.setAttribute('rx', String(height / 2));
      blur.current!.setAttribute('stdDeviation', String(next.blur));
    }
    function move(snap = false) {
      const active = links.find(link => link.getAttribute('aria-current') === 'page') ?? null;
      const destination = pointed ?? focused;
      const activeBox = box(active);
      const hoverBox = destination && destination !== active ? box(destination) : {...(active ? activeBox : rendered.current?.hover ?? empty), opacity: 0};
      const key = JSON.stringify([activeBox, hoverBox, reduced.matches]);
      if (key === targetKey) return;
      targetKey = key;
      cancelAnimationFrame(frame);
      const next: Frame = {selected: activeBox, hover: hoverBox, blur: 0};
      if (!rendered.current || reduced.matches || snap) { paint(next); return; }
      const previous = rendered.current;
      // A new hover buds from the selected pill, including when re-entering
      // after the previous hover has completely merged back into it.
      const start: Frame = {...previous, hover: previous.hover.opacity < .01
        ? {...(active ? previous.selected : hoverBox), opacity: 1} : previous.hover};
      const startTime = performance.now();
      function tick(now: number) {
        const progress = Math.min(1, (now - startTime) / 460);
        const eased = 1 - (1 - progress) ** 3;
        const joining = activeBox.opacity > 0 && (start.hover.opacity > 0 || hoverBox.opacity > 0);
        const softness = joining ? Math.max(start.blur * (1 - progress), 6.5 * Math.sin(Math.PI * progress)) : 0;
        paint({selected: mix(start.selected, activeBox, eased), hover: mix(start.hover, hoverBox, eased), blur: softness});
        if (progress < 1) frame = requestAnimationFrame(tick);
        else paint(next);
      }
      frame = requestAnimationFrame(tick);
    }
    function linkOf(target: EventTarget | null) {
      const link = target instanceof Element ? target.closest<HTMLElement>('[data-slot="navigation-menu-link"]') : null;
      return link && host!.contains(link) ? link : null;
    }
    function point(event: PointerEvent) {
      if (event.pointerType === 'touch') return;
      const link = linkOf(event.target);
      if (pointed !== link) { pointed = link; focused = null; move(); }
    }
    function leave() { pointed = null; move(); }
    function focus(event: FocusEvent) {
      const link = linkOf(event.target);
      focused = link?.matches(':focus-visible') ? link : null;
      if (focused) pointed = null;
      move();
    }
    function unfocus(event: FocusEvent) {
      focused = linkOf(event.relatedTarget);
      move();
    }
    const resize = new ResizeObserver(() => move(true));
    resize.observe(host);
    links.forEach(link => resize.observe(link));
    host.addEventListener('pointermove', point);
    host.addEventListener('pointerleave', leave);
    host.addEventListener('focusin', focus);
    host.addEventListener('focusout', unfocus);
    const reduce = () => move(true);
    reduced.addEventListener('change', reduce);
    move();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      host.removeEventListener('pointermove', point);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('focusin', focus);
      host.removeEventListener('focusout', unfocus);
      reduced.removeEventListener('change', reduce);
    };
  }, [current]);

  return <li ref={layer} className="nav-liquid-layer" role="presentation" aria-hidden="true">
    <svg width="100%" height="100%" focusable="false">
      <defs>
        <filter id={id} x="-10%" y="-70%" width="120%" height="240%" colorInterpolationFilters="sRGB">
          <feGaussianBlur ref={blur} in="SourceGraphic" stdDeviation="0" result="soft"/>
          <feColorMatrix in="soft" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" result="joined"/>
          <feComposite in="SourceGraphic" in2="joined" operator="atop"/>
        </filter>
      </defs>
      <g filter={`url(#${id})`}>
        <rect ref={hover} className="nav-hover-shape" x="0" y="2" width="0" height="32" rx="16"/>
        <rect ref={selected} className="nav-selected-shape" x="0" y="2" width="0" height="32" rx="16"/>
      </g>
    </svg>
  </li>;
}
