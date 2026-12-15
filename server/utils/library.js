// Helpers for finding models in a folder: which files count as models, which
// subfolders belong to a model, and how loose files group into models. Import
// Folder uses them. They only read; nothing here writes, moves or deletes files.
const fs = require('fs');
const fsPromises = fs.promises;
const path = require('path');

// Extensions that actually represent 3D models, CAD files, G-code, or model archives (#78)
const MODEL_TRIGGER_EXTENSIONS = ['.stl', '.gcode', '.bgcode', '.3mf', '.step', '.stp', '.f3d', '.scad', '.obj', '.amf', '.glb', '.gltf', '.ply', '.zip', '.7z', '.rar'];
const DOCUMENT_EXTENSIONS = ['.pdf', '.txt', '.md'];
// Files kept with a model but never a model on their own: an OBJ's .mtl holds its colors,
// and a .gltf can keep its mesh data in a .bin file beside it.
const COMPANION_EXTENSIONS = ['.mtl', '.bin'];
const SUPPORTED_EXTENSIONS = [...MODEL_TRIGGER_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...COMPANION_EXTENSIONS];
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

function getFileType(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.stl') return 'stl';
  if (ext === '.gcode' || ext === '.bgcode') return 'gcode';
  if (ext === '.3mf') return '3mf';
  if (ext === '.step' || ext === '.stp') return 'step';
  if (ext === '.f3d') return 'f3d';
  if (ext === '.scad') return 'scad';
  if (ext === '.obj') return 'obj';
  if (ext === '.mtl') return 'mtl';
  if (ext === '.amf') return 'amf';
  if (ext === '.glb' || ext === '.gltf') return 'gltf';
  if (ext === '.bin') return 'bin';
  if (ext === '.ply') return 'ply';
  if (ext === '.zip' || ext === '.7z' || ext === '.rar') return 'zip';
  if (ext === '.pdf' || ext === '.txt' || ext === '.md') return 'document';
  if (IMAGE_EXTENSIONS.includes(ext)) return 'image';
  return 'other';
}

/**
 * Recognizes generic subfolder names commonly found inside downloaded 3D model folders
 * (e.g. "stl files", "files", "Version 1", "Version 2", "supported", "parts") so they
 * are grouped under their parent model folder instead of becoming standalone models (#78).
 */
function isModelInternalSubfolder(folderName) {
  if (!folderName) return false;
  const normalized = folderName.trim().toLowerCase();
  const exactMatches = new Set([
    'files', 'file', 'stl', 'stls', 'stl files', 'stl_files', 'stl-files',
    '3mf', '3mfs', '3mf files', '3mf_files', '3mf-files',
    'step', 'steps', 'step files', 'step_files', 'step-files', 'stp',
    'obj', 'objs', 'obj files', 'gcode', 'gcodes', 'gcode files',
    'f3d', 'scad', 'cad', 'cad files',
    'model', 'models', 'part', 'parts', 'pieces', 'components', 'plates',
    'print files', 'print_files', 'print-files', 'printable', 'printables',
    'supported', 'unsupported', 'presupported', 'pre-supported', 'pre_supported',
    'hollow', 'hollowed', 'solid', 'chitubox', 'lychee', 'bambu', 'orcaslicer',
    'images', 'image', 'img', 'imgs', 'pictures', 'photos', 'renders', 'render',
    'preview', 'previews', 'thumb', 'thumbs', 'thumbnails',
    'doc', 'docs', 'documentation', 'license', 'licenses', 'readme', 'info'
  ]);
  if (exactMatches.has(normalized)) return true;
  if (/^(version|ver|rev|v|mk|mark|release|rel|update|part|plate)\s*[\d._-]+(\b.*)?$/i.test(normalized)) return true;
  if (/^(stl|3mf|step|stp|obj|gcode|cad|supported|unsupported|presupported)\b/i.test(normalized)) return true;
  return false;
}

async function directoryContainsModelFiles(dirPath, maxDepth = 3) {
  if (maxDepth < 0) return false;
  let entries;
  try {
    entries = await fsPromises.readdir(dirPath, { withFileTypes: true });
  } catch (e) {
    return false;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (MODEL_TRIGGER_EXTENSIONS.includes(ext)) return true;
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (await directoryContainsModelFiles(path.join(dirPath, entry.name), maxDepth - 1)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Groups files in a single directory by their normalized base name (without extension).
 * Used by Import Folder in File Mode, and for loose files at the top of an imported folder.
 * Automatically couples companion images (.png, .jpg, .webp), slicer files (.gcode), and docs.
 */
function groupFilesByBaseName(fileItems, dirPath) {
  const groups = new Map();
  const unattachedImages = [];

  for (const item of fileItems) {
    const isDir = typeof item.isDirectory === 'function' ? item.isDirectory() : item.isDirectory;
    if (isDir) continue;

    const ext = path.extname(item.name).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.includes(ext) && !IMAGE_EXTENSIONS.includes(ext)) continue;

    const stem = path.parse(item.name).name;
    const normStem = stem.trim().toLowerCase();
    const isModelFile = MODEL_TRIGGER_EXTENSIONS.includes(ext);
    const isImage = IMAGE_EXTENSIONS.includes(ext);
    const isGcode = (ext === '.gcode' || ext === '.bgcode');

    const fileObj = {
      filename: item.name,
      filePath: path.join(dirPath, item.name),
      relName: item.name,
      ext,
      stem,
      normStem,
      isModelFile,
      isImage,
      isGcode
    };

    if (isImage) {
      unattachedImages.push(fileObj);
    }

    if (!groups.has(normStem)) {
      groups.set(normStem, {
        stem,
        normStem,
        files: [],
        modelFiles: [],
        images: [],
        gcodes: []
      });
    }

    const g = groups.get(normStem);
    g.files.push(fileObj);
    if (isModelFile) g.modelFiles.push(fileObj);
    if (isImage) g.images.push(fileObj);
    if (isGcode) g.gcodes.push(fileObj);
  }

  // Model groups that contain at least one 3D / CAD / trigger model file
  const activeModelGroups = Array.from(groups.values()).filter(g => g.modelFiles.length > 0);

  // Check unattached images for companion patterns like stem_thumb, stem-cover, or normalized punctuation
  for (const img of unattachedImages) {
    const exactGroup = groups.get(img.normStem);
    if (exactGroup && exactGroup.modelFiles.length > 0) continue;

    for (const mg of activeModelGroups) {
      const p = mg.normStem;
      const imgName = img.normStem;
      if (
        imgName === `${p}_thumb` || imgName === `${p}_cover` || imgName === `${p}_preview` ||
        imgName === `${p}-thumb` || imgName === `${p}-cover` || imgName === `${p}-preview` ||
        imgName.replace(/[-_ ]+/g, ' ') === p.replace(/[-_ ]+/g, ' ')
      ) {
        if (!mg.files.some(f => f.filePath === img.filePath)) {
          mg.files.push(img);
          mg.images.push(img);
        }
        break;
      }
    }
  }

  // If there is exactly one model group in this directory and it has no image yet,
  // see if there is any generic cover image (cover.jpg, thumbnail.png, etc.)
  if (activeModelGroups.length === 1 && activeModelGroups[0].images.length === 0) {
    const singleGroup = activeModelGroups[0];
    const genericCover = unattachedImages.find(img => {
      const n = img.normStem;
      return n === 'cover' || n === 'thumbnail' || n === 'preview' || n === 'thumb' || n === 'image';
    }) || unattachedImages[0];
    if (genericCover && !singleGroup.files.some(f => f.filePath === genericCover.filePath)) {
      singleGroup.files.push(genericCover);
      singleGroup.images.push(genericCover);
    }
  }

  return activeModelGroups;
}

module.exports = {
  getFileType,
  isModelInternalSubfolder,
  groupFilesByBaseName,
  directoryContainsModelFiles,
  MODEL_TRIGGER_EXTENSIONS,
  DOCUMENT_EXTENSIONS,
  COMPANION_EXTENSIONS,
  SUPPORTED_EXTENSIONS,
  IMAGE_EXTENSIONS
};
