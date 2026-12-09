/**
 * Is the user typing text into something? Then letters and Space must just
 * type - not skip a move (Space) or open the mic (M).
 */
export function isTyping(el) {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/i.test(el.type);
}
