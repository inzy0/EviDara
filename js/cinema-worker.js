// Runs the Cinema backdrop off the main thread: WebGL context creation, shader builds and every frame happen
// here, so scrolling and typing on the page never wait for the GPU. The page posts size, pointer, scroll,
// page changes and visibility (js/cinema3d.js). Loaded unbundled, so three comes by its vendored path.
import * as THREE from '../vendor/three/three.module.min.js';
import { createCinema } from './cinema-scene.js';

let S = null;
self.onmessage = ({ data: m }) => {
  if (m.t === 'init') {
    try { S = createCinema(THREE, m.canvas, m.opts); } catch { S = null; }
    self.postMessage({ t: S ? 'ok' : 'fail' });
    return;
  }
  if (!S) return;
  if (m.t === 'size') S.resize(m.w, m.h);
  else if (m.t === 'ptr') S.pointer(m.x, m.y);
  else if (m.t === 'scroll') S.scroll(m.v);
  else if (m.t === 'kick') S.kick();
  else if (m.t === 'hidden') S.setHidden(m.v);
  else if (m.t === 'motion') S.setMotion(m.v);
  else if (m.t === 'stop') { S.dispose(); S = null; self.close(); }
};
