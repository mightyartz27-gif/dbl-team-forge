// Makes every horizontal strip (.scroll-x) usable with a mouse or trackpad on a computer:
//  - the mouse wheel scrolls it sideways (then hands back to the page at either end);
//  - click-and-drag scrolls it, without triggering the chip or card you started on;
//  - a thin scrollbar is shown on computers (see index.css).
// Wide tables opt out of wheel capture with data-wheel="native" so the page still scrolls down
// over them; they keep drag, Shift+wheel and the scrollbar.
// Touch devices are untouched: they already swipe natively.

const strip = (t: EventTarget | null) => (t instanceof Element ? (t.closest('.scroll-x') as HTMLElement | null) : null);
const overflows = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1;

export function installDesktopScroll() {
  if (typeof window === 'undefined') return;

  window.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // zoom, or already sideways
    const el = strip(e.target);
    if (!el || el.dataset.wheel === 'native' || !overflows(el)) return;
    const dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    const atStart = el.scrollLeft <= 0 && dy < 0;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && dy > 0;
    if (atStart || atEnd) return; // let the page scroll
    e.preventDefault();
    el.scrollLeft += dy;
  }, { passive: false });

  let drag: { el: HTMLElement; x: number; left: number; moved: boolean; id: number; snap: string } | null = null;
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const el = strip(e.target);
    if (!el || !overflows(el)) return;
    if (e.target instanceof Element && e.target.closest('input, select, textarea')) return;
    drag = { el, x: e.clientX, left: el.scrollLeft, moved: false, id: e.pointerId, snap: el.style.scrollSnapType };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 6) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.el.style.scrollSnapType = 'none'; // snapping fights a drag
      drag.el.style.cursor = 'grabbing';
      drag.el.style.userSelect = 'none';
    }
    drag.el.scrollLeft = drag.left - dx;
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    if (!d.moved) return;
    d.el.style.cursor = '';
    d.el.style.userSelect = '';
    d.el.style.scrollSnapType = d.snap;
    // swallow the click that ends a drag, so dragging over a chip doesn't select it
    const swallow = (c: Event) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50); // no click came (released outside)
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
