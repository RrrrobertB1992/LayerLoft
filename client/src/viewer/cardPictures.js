// Pictures for model cards that have none yet (issue #67), as today's Models page
// makes them: the model's 3D file is drawn once in this browser, at an angle, with
// its own colors, and the picture is shown on the card. Whoever may change the model
// also saves it as the model's cover, so it is there for everyone next time. One
// file is drawn at a time, on one hidden canvas. Only the files are read; nothing is
// written to them.
import * as THREE from 'three';
import { loadFile, disposeObject } from './loaders.js';

const WIDTH = 400;
const HEIGHT = 400;
const queue = [];
let busy = false;
let renderer = null;
let scene = null;
let camera = null;
const made = new Map(); // model id -> picture (a data: address), or null when it failed

function setUp() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.setPixelRatio(1);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x161625);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(1, 2, 1.5);
  scene.add(sun);
  const back = new THREE.DirectionalLight(0xffffff, 0.8);
  back.position.set(-1, 1, -1.5);
  scene.add(back);
  camera = new THREE.PerspectiveCamera(35, WIDTH / HEIGHT, 0.1, 10000);
}

/** Draws one file and gives its picture: the model filling the square at an angle. */
async function draw(file, color) {
  setUp();
  const loaded = await loadFile(file, color);
  const object = loaded.object;
  scene.add(object);
  try {
    const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
    const d = (sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov) / 2)) * 1.02;
    camera.position.copy(sphere.center).add(new THREE.Vector3(0.8, 0.7, 1).normalize().multiplyScalar(d));
    camera.near = d / 100;
    camera.far = d * 10;
    camera.updateProjectionMatrix();
    camera.lookAt(sphere.center);
    renderer.render(scene, camera);
    return renderer.domElement.toDataURL('image/png');
  } finally {
    scene.remove(object);
    disposeObject(object);
  }
}

async function saveAsCover(modelId, dataUrl) {
  const blob = await (await fetch(dataUrl)).blob();
  const form = new FormData();
  form.append('thumbnail', new File([blob], `thumb_${modelId}.png`, { type: 'image/png' }));
  const headers = {};
  const csrf = localStorage.getItem('pv_csrf_token');
  if (csrf) headers['X-CSRF-Token'] = csrf;
  await fetch(`/api/models/${Number(modelId)}/thumbnail`, { method: 'POST', body: form, headers, credentials: 'same-origin' });
}

async function next() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  try {
    if (!job.wanted()) { job.resolve(null); return; }
    const picture = await draw(job.file, job.color);
    made.set(job.id, picture);
    job.resolve(picture);
    if (job.save) saveAsCover(job.id, picture).catch(() => { /* shown anyway; made again next time */ });
  } catch (e) {
    made.set(job.id, null);
    job.resolve(null);
  } finally {
    busy = false;
    // Give the page a moment between files, so scrolling stays smooth.
    setTimeout(next, 30);
  }
}

/**
 * A picture for a model card with none: resolves to a data: address, or null when
 * the file can't be drawn. wanted() says whether the card still wants it (a card
 * scrolled away and gone needn't be drawn). save: also save it as the model's cover.
 */
export function cardPicture({ id, file, color = 0x00ccee, save = false, wanted = () => true }) {
  if (made.has(id)) return Promise.resolve(made.get(id));
  return new Promise(resolve => {
    queue.push({ id, file, color, save, wanted, resolve });
    next();
  });
}
