import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { contains } from '../game/geometry.js';
import { levels } from '../game/levels.js';

const [editPath, designPath, basePath] = process.argv.slice(2);
if (!editPath || !designPath) throw new Error('Usage: node tools/replace-level-targets.mjs EDIT.png DESIGN.json [BASE.png]');
const design = JSON.parse(await readFile(designPath, 'utf8'));
const entry = levels.find(entry => entry.id === (design.level?.level_id ?? levels[0].id));
if (!entry) throw new Error('Register the new level in game/levels.js first.');
const root = path.resolve(import.meta.dirname, '../levels', entry.folder);
const source = path.join(root, 'source/scene_master.svg');
const edit = await readFile(editPath);
const [width, height] = design.size;
function assertPngDimensions(png) {
  if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
    throw new Error('Target coordinates do not match the PNG dimensions.');
  }
}
assertPngDimensions(edit);

const creating = Boolean(basePath);
let level;
let originalBase;
let base;
let previousTargets;
if (creating) {
  if (!design.level || await access(source).then(() => true, () => false)) {
    throw new Error('A new level needs metadata and an unused master path.');
  }
  level = structuredClone(design.level);
  base = await readFile(basePath);
  assertPngDimensions(base);
  originalBase = `<g id="base" inkscape:groupmode="layer" inkscape:label="无隐藏物底图"><image style="filter:grayscale(1)" width="${level.image.width}" height="${level.image.height}" xlink:href="data:image/png;base64,${base.toString('base64')}"/></g>`;
  const existing = levels.filter(other => other.id !== entry.id);
  const metadata = await Promise.all(existing.map(other => readFile(path.resolve(root, '..', other.folder, 'data/level.json'), 'utf8')));
  previousTargets = metadata.flatMap(json => JSON.parse(json).targets);
} else {
  const master = await readFile(source, 'utf8');
  level = JSON.parse(master.match(/<metadata id="level-data"><!\[CDATA\[([\s\S]*?)\]\]><\/metadata>/)[1]);
  originalBase = master.match(/<g id="base"[\s\S]*?<\/g>/)[0];
  previousTargets = level.targets;
}
const { width: exportWidth, height: exportHeight } = level.image;

const oldNames = new Set(previousTargets.map(target => target.name));
const newNames = new Set(design.targets.map(target => target.name));
if (design.targets.length !== level.target_count || newNames.size !== level.target_count || [...newNames].some(name => oldNames.has(name))) {
  throw new Error('Provide a full set of distinct targets with no overlap with the previous version.');
}

const sx = exportWidth / width;
const sy = exportHeight / height;
const normalize = ([x, y]) => [x / width, y / height];
const definitions = [
  `<image id="contextual-scene" style="filter:grayscale(1)" width="${exportWidth}" height="${exportHeight}" xlink:href="data:image/png;base64,${edit.toString('base64')}"/>`,
];
const layers = [];
level.targets = design.targets.map(target => {
  const { name, label, carrier, polygon, hint, clip, icon } = target;
  const id = `${name}_01`;
  if (!contains(hint, polygon)) throw new Error(`Hint is outside the silhouette for ${name}.`);
  const clipPoints = clip.map(([x,y]) => [x * sx, y * sy]);
  const clipX = clipPoints.map(point => point[0]);
  const clipY = clipPoints.map(point => point[1]);
  const x = Math.floor(Math.min(...clipX)) - 1;
  const y = Math.floor(Math.min(...clipY)) - 1;
  const right = Math.ceil(Math.max(...clipX)) + 1;
  const bottom = Math.ceil(Math.max(...clipY)) + 1;
  definitions.push(`<clipPath id="patch-${id}"><polygon points="${clipPoints.map(point => point.join(',')).join(' ')}"/></clipPath>`);
  definitions.push(`<g id="reference-${id}"><g fill="none" stroke="#111" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">${icon}</g></g>`);
  layers.push(`<g id="${id}" inkscape:groupmode="layer" inkscape:label="藏物 · ${label}" data-target="${id}"><g clip-path="url(#patch-${id})"><use xlink:href="#contextual-scene"/></g></g>`);
  return {
    id, name, display_name: label, category: target.category, difficulty: target.difficulty,
    hide_style: 'shape_borrow', carrier, shape: 'polygon', points: polygon.map(normalize),
    hint_point: normalize(hint), icon: `export/icons/${id}.svg`,
    icon_bounds: { x: 0, y: 0, width: 90, height: 90 },
    art_bounds: { x, y, width: right - x, height: bottom - y },
    art_mode: 'contextual_raster_patch',
  };
});

if (creating) {
  await mkdir(path.join(root, 'source'), { recursive: true });
  await writeFile(path.join(root, 'source/scene_base.png'), base, { flag: 'wx' });
} else {
  const archive = path.resolve(root, `../../archive/${entry.id}_v${level.version.replaceAll('.', '_')}`);
  if (await access(archive).then(() => true, () => false)) throw new Error(`Archive already exists: ${archive}`);
  await cp(root, archive, { recursive: true, errorOnExist: true, force: false });
}

level.version = design.version;
level.production_note = '先观察场景中可借用的轮廓，再选物品；八件目标均有独立环境局部图层。';
const revised = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${exportWidth}" height="${exportHeight}" viewBox="0 0 ${exportWidth} ${exportHeight}"><title>${entry.name} · ${level.version}</title><metadata id="level-data"><![CDATA[${JSON.stringify(level, null, 2)}]]></metadata><defs>${definitions.join('\n')}</defs>${originalBase}${layers.join('\n')}</svg>`;
await writeFile(path.join(root, 'source/context_edit.png'), edit);
await writeFile(source, revised, 'utf8');
console.log(`Wrote ${entry.id} ${level.version} with ${level.target_count} new targets.`);
