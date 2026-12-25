// The entry of build-boardview-frame.mjs --3d: src/boardview/frame.js (its messages are there) with the 3D view. It is not under
// src/, because it imports three's Draco loader, which a site that vendors boarddd's modules shall not need.
// Its policy needs worker-src blob: when a Draco-compressed model is handed in: three decodes it in a worker.
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { runFrame } from '../src/boardview/frame-run.js';
import { createSolidView } from '../src/boardview3d/solid.js';

/** three's Draco loader with its decoder handed in: it would fetch the two files, and here there is no network. */
class HandedDraco extends DRACOLoader {
  constructor({ js, wasm }) {
    super();
    this.handed = { text: typeof js === 'string' ? js : new TextDecoder().decode(js), arraybuffer: wasm };
    this.setDecoderPath('handed/');
    this.setWorkerLimit(2);
  }

  _loadLibrary(_url, kind) {
    return Promise.resolve(this.handed[kind]);
  }
}

runFrame({ solid: createSolidView, draco: (decoder) => new HandedDraco(decoder) });
