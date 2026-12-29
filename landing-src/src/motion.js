/* Motion policy for the home page's 3D scenes.
   - "Reduce motion" in the OS (Windows: Settings › Accessibility › Visual effects › Animation effects off; macOS:
     Reduce motion) used to freeze every scene. Many laptops have it on without the owner knowing, so the atlas and
     rings looked broken there while phones moved. Now it means calm: the same scenes turn at 40% speed, with no
     scroll-driven spin or flicks.
   - The page's own Pause motion button (and the atlas's) stops everything, and is remembered on this device
     (localStorage 'evd-motion' = 'off'). It applies live through the 'evd-motion' window event. */

export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const motionOff = () => { try { return localStorage.getItem('evd-motion') === 'off'; } catch { return false; } };
export const speed = () => (motionOff() ? 0 : calm() ? 0.4 : 1);
export function setMotion(on) {
  try { if (on) localStorage.removeItem('evd-motion'); else localStorage.setItem('evd-motion', 'off'); } catch { /* private mode */ }
  window.dispatchEvent(new CustomEvent('evd-motion', { detail: { on } }));
}
// Call fn whenever the motion setting changes (button or OS setting); returns an unsubscribe.
export function onMotion(fn) {
  const q = window.matchMedia('(prefers-reduced-motion: reduce)');
  window.addEventListener('evd-motion', fn); q.addEventListener?.('change', fn);
  return () => { window.removeEventListener('evd-motion', fn); q.removeEventListener?.('change', fn); };
}
