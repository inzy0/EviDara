// Runs the Evidence Atlas globe off the main thread (see js/atlas-scene.js). Loaded unbundled.
import * as THREE from '../vendor/three/three.module.min.js';
import { createAtlasScene } from './atlas-scene.js';

let S = null;
const post = m => self.postMessage(m);
self.onmessage = ({ data: m }) => {
  if (m.t === 'init') {
    try { S = createAtlasScene(THREE, m.canvas, m.init, post); post({ t: 'ok' }); }
    catch (e) { S = null; post({ t: 'fail', e: String(e && e.message || e) }); }
    return;
  }
  if (!S) return;
  S.handle(m);
  if (m.t === 'stop') { S = null; self.close(); }
};
