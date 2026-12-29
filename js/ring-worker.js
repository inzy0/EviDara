// Runs the home page's evidence ring off the main thread (see js/ring-scene.js): the WebGL context, shader builds
// and every frame happen here, so the page stays responsive while the ring starts. Loaded unbundled.
import * as THREE from '../vendor/three/three.module.min.js';
import { createRing } from './ring-scene.js';

let S = null;
self.onmessage = ({ data: m }) => {
  if (m.t === 'init') {
    try { S = createRing(THREE, m.canvas, m.opts); self.postMessage({ t: 'ok' }); }
    catch (e) { S = null; self.postMessage({ t: 'fail', e: String(e && e.message || e) }); }
    return;
  }
  if (!S) return;
  switch (m.t) {
    case 'size': S.resize(m.w, m.h); break;
    case 'state': S.state(m.s); break;
    case 'point': S.point(m.x, m.y); break;
    case 'touchEnd': S.touchEnd(); break;
    case 'click': S.click(m.x, m.y); break;
    case 'motion': S.motion(m.still, m.sp); break;
    case 'run': S.run(m.v); break;
    case 'destroy': S.destroy(); S = null; self.close(); break;
  }
};
