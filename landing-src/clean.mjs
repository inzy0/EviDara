// Remove the previous bundle (hashed file names pile up otherwise). Only /landing/assets is touched.
import { rmSync } from 'node:fs';
rmSync(new URL('../landing/assets', import.meta.url), { recursive: true, force: true });
