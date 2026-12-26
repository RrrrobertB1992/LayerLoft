// Which of a model's files the new viewer can draw, and which way up each one is,
// without loading three.js, so the pages that only ask stay small.

export const VIEWABLE_TYPES = ['stl', '3mf', 'obj', 'amf', 'gltf', 'glb', 'ply', 'step', 'stp'];

export const typeOf = f => {
  const t = String((f && f.file_type) || '').toLowerCase();
  return t === 'stp' ? 'step' : t === 'glb' ? 'gltf' : t;
};
// STL, 3MF, AMF, PLY and STEP are Z-up; OBJ and glTF Y-up (as today's viewer).
export const defaultUpAxis = type => (['obj', 'gltf', 'glb'].includes(type) ? 'y' : 'z');
export const upAxisOf = f => (f && (f.up_axis === 'y' || f.up_axis === 'z') ? f.up_axis : defaultUpAxis(typeOf(f)));
export const canView = f => VIEWABLE_TYPES.includes(typeOf(f));
