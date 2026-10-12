import { useEffect, useRef } from 'react';

/**
 * Brings what a person just asked for into view: a form opened by a button further down the page,
 * a result that arrived, a section a chip points at. Without it the change happens off-screen and the
 * click looks like it did nothing.
 *
 * Left alone when it is already well placed, since moving it then is only jarring:
 *   default    its top is in the upper half of the screen (a section, a result, a tool's form)
 *   `nearest`  all of it is on screen (an editor opening in place of a row: only scrolled by what is hidden)
 * With `focus`, on a device with a mouse the cursor goes to the field only the person can fill
 * (`aria-invalid`), else the first field; on a phone that would pop the keyboard up, so it does not.
 */
export function reveal(element, { focus = false, force = false, nearest = false } = {}) {
  if (!element) return;
  const { top, bottom, height } = element.getBoundingClientRect();
  const room = window.innerHeight;
  const hidden = top < 64 || (nearest ? bottom > room : top > room * 0.5);
  if (force || hidden) element.scrollIntoView({ behavior: 'smooth', block: nearest && height < room - 80 ? 'nearest' : 'start' });
  if (focus && window.matchMedia?.('(pointer: fine)').matches) {
    const field = element.querySelector('[aria-invalid="true"]') ?? element.querySelector('input:not([disabled]), textarea, select');
    field?.focus({ preventScroll: true });
  }
}

/** For an editor that opens in place (a row, a list item): it shows itself, whole, when it opens. */
export function useRevealOnMount(options = { nearest: true, focus: true }) {
  const ref = useRef(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => reveal(ref.current, options));
    return () => cancelAnimationFrame(frame);
    // Once, when the editor opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}
