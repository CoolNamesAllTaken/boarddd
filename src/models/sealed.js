// A GLTFLoader for a model that came from somebody: it reads what is in the file and nothing else. glTF may name buffers and
// pictures by address, and three.js would fetch them: from the page's own site with the person's cookies, or from anywhere.
import { LoadingManager } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/** Data in the file itself, and the blobs the loader makes of it. */
const INSIDE = /^(data|blob):/i;

export function sealedLoader() {
  const manager = new LoadingManager();
  manager.setURLModifier((url) => {
    if (!INSIDE.test(url)) throw new Error('The model names a file outside itself');
    return url;
  });
  return new GLTFLoader(manager);
}
