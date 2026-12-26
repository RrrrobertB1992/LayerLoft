// The filament and painted colors of OrcaSlicer, Bambu Studio and PrusaSlicer 3MF
// projects (#32): the very same file today's viewer uses, public/js/slicer3mf.js, so a
// project shows the same colors on both pages. In a browser it puts itself on
// globalThis.SlicerColors. Only the file is read: nothing is ever written back.
import * as THREE from 'three';
import * as fflate from 'three/examples/jsm/libs/fflate.module.js';
import '../../../public/js/slicer3mf.js';

const SlicerColors = globalThis.SlicerColors;
const color = new THREE.Color();

/**
 * Reads a 3MF as a slicer project with its colors, or returns null when it isn't one
 * (or can't be read that way), so the 3MF reader takes it as before.
 */
export function readSlicerProject(buffer) {
  if (!SlicerColors) return null;
  let group = null;
  try {
    group = SlicerColors.parseSlicerProject(buffer, THREE, fflate);
  } catch (e) {
    console.warn('[3MF] Could not read the slicer colors, showing the model without them:', e && e.message);
    return null;
  }
  if (!group) return null;
  // The colors are the slicer's sRGB values, as #32 shows them; this three.js keeps
  // vertex colors linear, so they are turned to linear once to look the same.
  group.traverse(o => {
    const a = o.isMesh && o.geometry && o.geometry.attributes.color;
    if (!a) return;
    for (let i = 0; i < a.count; i++) {
      color.setRGB(a.getX(i), a.getY(i), a.getZ(i), THREE.SRGBColorSpace);
      a.setXYZ(i, color.r, color.g, color.b);
    }
    a.needsUpdate = true;
  });
  return group;
}
