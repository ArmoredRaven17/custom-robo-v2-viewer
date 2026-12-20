// Custom Robo V2 Viewer: pick a robo body, equip a gun, bomb, pod and legs.
// Data: data/index.json + data/models/*.glb + data/tex/*.png, built by the extract tools (tools\n64v2\convert_v2.py) and
// copied here by scripts/build_viewer.py. Layout and conventions follow the GameCube Custom Robo Viewer.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BONES, bones, scales } from './pose.js';
import { Battle } from './battle.js?v=61';

const SLOTS = ['gun', 'bomb', 'pod', 'legs'];
const KINDS = ['robo', ...SLOTS];
const THEMES = [
  { name: 'P1', css: '#7B0808', icon: 'ui/theme_p1.png' }, { name: 'P2', css: '#002973', icon: 'ui/theme_p2.png' },
  { name: 'P3', css: '#006300', icon: 'ui/theme_p3.png' }, { name: 'P4', css: '#7B6B00', icon: 'ui/theme_p4.png' }];
const DEFAULT = { robo: 0, face: -1, gun: 0, bomb: 0, pod: 0, legs: 0, motion: 0 };
// Every model file stores its pieces at their rest-pose place on the robo, for one side of the body. The pieces
// listed here are drawn a second time mirrored in x: the robo body's upper arm (g3) and thigh (g4), and both pieces of
// the legs part (shin, foot). The gun (right forearm) and the bomb (left forearm) are one-sided.
const MIRROR = { robo: ['g3', 'g4'], legs: ['g0', 'g1'], pod: ['g0'] };
const $ = id => document.getElementById(id);

// ---- scene ---------------------------------------------------------------------------------------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1013);
const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x404858, 1.7));
const key = new THREE.DirectionalLight(0xffffff, 2.4);
key.position.set(2, 4, 3);
scene.add(key);
const rim = new THREE.DirectionalLight(0xbcd4ff, 1.0);
rim.position.set(-3, 2, -3);
scene.add(rim);

// Robos face +z in the game's model space (the head's forward axis), which is also the default camera side.
const rig = new THREE.Group();
scene.add(rig);
// The floor has no edges: its lines stay under the robo wherever it goes (snapped to whole cells, so they do not
// appear to move) and its fade is centred on the robo. Walking and running scroll it instead of moving the robo.
const GRID_CELL = 12 / 48;
const floorCentre = { value: new THREE.Vector2() };
const gridScroll = { z: 0 };
const grid = new THREE.GridHelper(12, 48, 0x343c4a, 0x343c4a);
grid.material.transparent = true;
grid.material.depthWrite = false;
grid.material.onBeforeCompile = sh => {
  sh.vertexShader = 'varying vec3 vFloorW;\n' + sh.vertexShader.replace('#include <project_vertex>',
    '#include <project_vertex>\nvFloorW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.uniforms.uCentre = floorCentre;
  sh.fragmentShader = 'varying vec3 vFloorW;\nuniform vec2 uCentre;\n' + sh.fragmentShader.replace('#include <color_fragment>',
    '#include <color_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(1.5, 5.0, length(vFloorW.xz - uCentre));');
};
scene.add(grid);

// ---- UI textures: crisp at any pixel ratio (as the GameCube viewer) ---------------------------------
const uiTextures = [['ui/panel_bg.png?v=2', '--panel-tex-size'], ['ui/nav_bg.png?v=2', '--nav-tex-size']]
  .map(([src, prop]) => { const im = new Image(); im.onload = sizeUiTextures; im.src = src; return [im, prop]; });
function sizeUiTextures() {
  const k = Math.max(1, Math.round(devicePixelRatio)) / devicePixelRatio;
  for (const [im, prop] of uiTextures) {
    if (im.naturalWidth) document.documentElement.style.setProperty(prop,
      `${im.naturalWidth * k}px ${im.naturalHeight * k}px`);
  }
}
(function watchRatio() {
  matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', () => { sizeUiTextures(); watchRatio(); },
    { once: true });
})();

// ---- models --------------------------------------------------------------------------------------
const loader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();
const glbCache = new Map();
const texCache = new Map();
let index;
const state = { ...DEFAULT };
const equipped = {};          // kind -> { item, objects: [Object3D], mixers: [AnimationMixer], actions, mats }
const shine = { value: 1 };
// Colour test: "colorize" as in an image editor - every colour of the robo body takes one hue and saturation and keeps
// its own lightness. x = hue (0-1), y = saturation, z = 1 when on. Used on the robo body's colour slots and on the parts of its picture that are not the face (faceMask).
const tint = { value: new THREE.Vector3(0, 0, 0) };
// Two-tone: the accent colour, for what is not the body's main colour (tint.json: main). z = 0 as the main colour, 1 its own colour, 2 left as the game has it
const tintB = { value: new THREE.Vector3(0, 0, 0) };
// Per-part colours: each of gun, bomb, pod and legs has its own pair (the body's, its own colour, or none)
const mk3 = () => ({ value: new THREE.Vector3(0, 0, 0) });
const tints = { robo: tint, gun: mk3(), bomb: mk3(), pod: mk3(), legs: mk3() }, tintsB = { robo: tintB, gun: mk3(), bomb: mk3(), pod: mk3(), legs: mk3() };
const NO_MAIN = { value: -1 }, MAIN_REACH = 40;
// 1 while the robo is a two-colour one (Bayonet): parts on its left side (mirrored copies, and the bomb) then take the opposite hue
const twoCol = { value: 0 };
// 1 while a two-colour robo is shown in Blue: its main colour (and gun) is then a deep blue, as the game's own is a light blue
const deepCol = { value: 0 };
// 1 while a two-colour robo is shown in Yellow: that is the game's own two colours changed over, each keeping its own strength
const flipCol = { value: 0 };
const blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
blackTex.needsUpdate = true;
const TINTS = { '': null, red: 0, yellow: 50, green: 120, blue: 220, orange: 28, purple: 280, cyan: 180, rose: 330, lime: 85, teal: 160 };      // lime, teal: added in the viewer first; the port does not have them yet
// Test, after Battle Revolution's own variants (which pair each colour with a second one, differently on each robo): the
// accent "by robo" is picked for the player from the robo's own design. It lies the same way round the colour wheel from
// the chosen colour as the robo's own accent does from its main colour (tint.json: main, acc): a neighbour (ACC_NEAR
// degrees) where the robo's own two colours are less than ACC_SPLIT apart, a contrast (ACC_FAR) where they are further.
const ACC_NEAR = 35, ACC_FAR = 150, ACC_SPLIT = 110, MONO_SHARE = 0.15;
let tintInfo = {};
// The hand-made table, gone through robo by robo (schemes.json, by the robo's English name). The rule above is only the
// first draft for a robo that has no entry yet. An entry may hold:
//   "accent": one word for every colour, or { red: ..., blue: ... } per colour ("default" for the rest):
//             a colour's name, a hue in degrees, "main" (one colour for the whole robo) or "original" (trim left as it is)
//   "swap":   names of colour slots to move between main and accent, where the automatic split has them wrong
//   "white":  names of colour slots that turn white whenever a colour is chosen (Ray II's light blue arms and legs)
//   "match":  on a shifted robo, names of colour slots that take the chosen colour itself (their own shade of it), so
//             they match the main colour instead of keeping their distance from it (Sol's blue trousers)
//   "dark":   { cyan: 0.7 }: for that colour, how much darker the body is made (1 = as usual), so it stands apart from
//             something kept (Stella's teal hair)
//   "shiftSlots": names of colour slots that are hue-shifted while the rest of the robo is recoloured as usual: their hue
//             moves by the distance from "shiftFrom" (degrees; the main colour if left out) to the chosen colour, so
//             they stay as far from it as they were (Tiger Roar's dark orange beside his lighter orange)
//   "light":  names of colour slots and pictures that take the chosen colour in a lighter, paler shade, so they match
//             the main colour but still stand apart from it (Bull Horn's and Jane's yellow animal print)
//   "faceRect": [left, top, right, bottom] (0..1): a patch of the protected face picture that is recoloured after all
//             (Amy's purple lipstick); "faceHue": [from, to] (degrees) limits it to texels of those hues, so the skin round it stays
//   "darker": names of colour slots that take the chosen colour in a darker shade (Parrot's orange arms and legs)
//   "bright": 2 = in every colour the recoloured body is that much brighter (Drake's very dark green armour)
//   "keep":   names of colour slots left as the game has them in every colour (an Aerial Beauty's hair)
//   "shift":  true = no recolouring: every hue on the body moves round the wheel by the same amount, far enough to
//             bring its main colour to the chosen one, so its colours keep their relationship (Sol's green, yellow, blue)
//             or { green: 230 }: for that colour, the hue (degrees) that is brought to the chosen one instead of the main colour
let schemes = {};
const shiftU = { value: new THREE.Vector2(0, 0) }, NO_SHIFT = { value: new THREE.Vector2(0, 0) };
fetch('schemes.json?b=' + Date.now()).then(r => r.ok ? r.json() : {}).then(d => { schemes = d; if (window.crSetTint) window.crSetTint(); if (window.crSchemes) window.crSchemes(); }).catch(() => {});
const swapped = [];      // { name, slot, acc uniform, base }: the body's colour slots, to apply "swap" 
const TINT_GLSL = `
uniform vec3 uTint;
uniform float uDeep;
uniform float uFlip;
uniform float uDark;
uniform vec3 uTintB;
uniform float uMain;
uniform vec2 uShift;                             // x: turns to move every hue by; y: 1 = this robo is hue-shifted (schemes.json "shift")
vec3 crRot(vec3 c, float turn) {                 // the same colour with its hue moved round the wheel; lightness and saturation kept
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn, l = (mx + mn) * 0.5;
  if (d < 0.001) return c;
  float st = d / (1.0 - abs(2.0 * l - 1.0));
  float h = (mx == c.r ? mod((c.g - c.b) / d + 6.0, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0) / 6.0 + turn;
  float q = l < 0.5 ? l * (1.0 + st) : l + st - l * st, p = 2.0 * l - q;
  vec3 t = fract(vec3(h + 1.0 / 3.0, h, h - 1.0 / 3.0) + 2.0), o;
  for (int i = 0; i < 3; i++) {
    float k = t[i];
    o[i] = k < 1.0 / 6.0 ? p + (q - p) * 6.0 * k : k < 0.5 ? q : k < 2.0 / 3.0 ? p + (q - p) * (2.0 / 3.0 - k) * 6.0 : p;
  }
  return o;
}
float crHue(vec3 c) {                            // a colour's hue, in turns
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn;
  if (d < 0.001) return 0.0;
  return (mx == c.r ? mod((c.g - c.b) / d + 6.0, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0) / 6.0;
}
float crAcc(vec3 c) {                            // 1 when the colour is not the body's main colour (uMain: its hue in degrees)
  if (uMain < 0.0) return 0.0;
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), d = mx - mn;
  if (d < 0.001 || d / (1.0 - abs(mx + mn - 1.0)) < 0.12) return 0.0;
  float h = mx == c.r ? mod((c.g - c.b) / d + 6.0, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
  return step(${MAIN_REACH}.0, abs(mod(h * 60.0 - uMain + 540.0, 360.0) - 180.0));
}
vec3 crColorize(vec3 c, float alt, float acc) {  // c: stored (gamma) colour; alt 1 = the opposite hue; acc 1 = an accent colour
  if (uShift.y > 0.5) return uTint.z < 0.5 ? c : crRot(c, uShift.x);
  bool b = acc > 0.5 && uTintB.z > 0.5;
  if (b ? uTintB.z > 1.5 : uTint.z < 0.5) return c;
  if (b ? false : uDeep > 2.5 ? false : uDeep > 1.5 ? alt > 0.5 : (uDeep > 0.5 && alt < 0.5)) c *= 0.5;      // uDeep 1: Bayonet's Blue; 2: its Orange, the same changed over; 3: its Purple, its Green changed over
  c *= uDark;
  float l = (max(c.r, max(c.g, c.b)) + min(c.r, min(c.g, c.b))) * 0.5;
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  float st = b ? uTintB.y : uFlip > 0.5 ? (mx - mn < 0.001 ? 0.0 : min((mx - mn) / (1.0 - abs(mx + mn - 1.0)), 1.0)) : uTint.y;
  float q = l < 0.5 ? l * (1.0 + st) : l + st - l * st, p = 2.0 * l - q;
  float hue = b ? uTintB.x : uFlip > 0.5 ? (alt < 0.5 ? 34.0 : 206.0) / 360.0 : uDeep > 2.5 ? (alt < 0.5 ? 300.0 : 120.0) / 360.0 : uDeep > 1.5 ? (alt < 0.5 ? 40.0 : 220.0) / 360.0 : uTint.x + 0.5 * alt;
  vec3 t = fract(vec3(hue + 1.0 / 3.0, hue, hue - 1.0 / 3.0) + 2.0);
  vec3 o;
  for (int i = 0; i < 3; i++) {
    float k = t[i];
    o[i] = k < 1.0 / 6.0 ? p + (q - p) * 6.0 * k : k < 0.5 ? q : k < 2.0 / 3.0 ? p + (q - p) * (2.0 / 3.0 - k) * 6.0 : p;
  }
  return o;
}
`;   // shared uniform: 1 = the two-tone shine, 0 = flat body colour
const view = { wire: false, points: false };

function loadGlb(file) {
  if (!glbCache.has(file)) glbCache.set(file, loader.loadAsync('data/models/' + file + '?b=' + (index.build || 0)));
  return glbCache.get(file);
}

const fxCache = new Map(), podshotCache = new Map();
/** A shot or blast effect file (data/fx/<kind>_NN.json): its data once loaded, null before. */
function loadFx(kind, i) {
  if (i === undefined || i === null) return null;
  const key = kind + '_' + String(i).padStart(2, '0');
  if (!fxCache.has(key)) {
    fxCache.set(key, null);
    fetch('data/fx/' + key + '.json?b=' + (index.build || 0)).then(r => (r.ok ? r.json() : null)).then(d => fxCache.set(key, d)).catch(() => {});
  }
  return fxCache.get(key);
}
function loadPodshot(i) {
  const item = index.podshots && index.podshots[i];
  if (!item) return null;
  if (!podshotCache.has(i)) {
    podshotCache.set(i, null);
    loadGlb(item.file).then(g => podshotCache.set(i, g)).catch(() => {});
    loadTex(item.tex[0]);
  }
  return podshotCache.get(i);
}
/** Start loading what a bomb or pod launches, so it is there by the time the key is pressed. */
function preloadLaunched(kind, item) {
  const f = item && item.fire;
  if (!f) return;
  if (kind === 'bomb' || kind === 'gun') loadFx('shot', f.shot);
  if (kind === 'pod') loadPodshot(f.shot);
  if (kind === 'bomb' || kind === 'pod') loadFx('blast', f.blast);
}

function loadTex(file) {
  if (!texCache.has(file)) {
    const t = texLoader.load('data/tex/' + file + '?b=' + (index.build || 0));
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    texCache.set(file, t);
  }
  return texCache.get(file);
}

/** The game's description of a robo or part (index.json desc / desc_en: [code, text] pieces; Z is a new line, the
 *  other letters are the game's text colours). English is a translation; the checkbox shows the original. */
let descSlot = 'gun';
function showDesc(el, item) {
  const jp = $('descJp').checked;
  let pieces = item && ((!jp && item.desc_en) || item.desc);
  // bombs and pods have a second text on the customize screen: how the shot is launched and what its blast does
  const note = pieces && ((!jp && item.desc_en && item.note_en) || item.note);
  if (note) pieces = [...pieces, ['Z', ''], ['Z', ''], ...note];
  el.hidden = !pieces;
  el.replaceChildren();
  if (!pieces) return;
  el.lang = !jp && item.desc_en ? 'en' : 'ja';
  pieces.forEach(([code, text], i) => {
    if (code === 'Z') {
      // the Japanese lines were wrapped for the game's text box: keep only the breaks before a heading or a gap
      const next = pieces[i + 1], prev = pieces[i - 1];
      const keep = el.lang === 'en' || !next || 'KIH'.includes(next[0]) || (prev && 'ZIH'.includes(prev[0]));
      if (keep && el.lastChild) el.append(document.createElement('br'));
      return;
    }
    if (!text.trim() && !el.lastChild) return;
    const span = document.createElement('span');
    if (code !== 'N') span.className = code;
    span.textContent = el.lang === 'ja' ? text.replace(/、 /g, '、') : text;
    el.append(span);
  });
}

/** The part's battle numbers from its weapon record (index.json stats: groups of [label, value] rows, one group
 *  per firing position). Times are frames, distances the game's units. */
const STAT_TIPS = {
  ATK: 'Attack: damage of one hit (a / b / c: it changes with each stage of the flight)', DWN: 'Down: knock-down build-up of one hit', Stun: 'Frames the target is held by a hit',
  SPD: 'Speed: travel speed', HMG: 'Homing: turn rate toward the target (the highest of the flight stages)',
  NUM: 'Number of projectiles: for a gun, rounds per trigger pull (x bullets per round); for a pod, how many can be out at once', Interval: 'Frames between rounds',
  Reach: 'Distance travelled before the shot expires', 'Hit size': 'Hit radius of the shot',
  Fuse: 'Frames it waits before exploding', SIZ: 'Size: blast radius as it grows',
  'Blast height': 'Height setting of the blast', TIM: 'Time: frames the blast lasts',
};
let statSlot = 'robo';
const STAT_SLOTS = ['robo', 'gun', 'bomb', 'pod', 'legs'];
const LEGS_STATS = ['Run speed', 'Acceleration', 'Turning', 'Jump power', 'Jump time', 'Air control', 'Landing', 'Gravity',
  'Air delay', 'Air recovery', 'Air jump height', 'Dash time', 'Dash speed'];
/** The level a number rests at: what the Standard Legs give it (100, except V2's jump reach, which rests at 1). */
const restLevel = slot => { const l = index.legs[0] && index.legs[0].levels; return l ? l[slot] : 100; };
const legsLevel = (legs, slot) => (legs && legs.levels ? legs.levels[slot] : restLevel(slot));
/** Legs have no numbers of their own: they set a level for 14 of the body's numbers (the Standard Legs' level = unchanged). */
function legsStats(item) {
  if (!item || !item.levels) return null;
  const names = index.legs_labels || LEGS_STATS;
  const rows = item.levels.map((v, k) => [names[k], v, restLevel(k)]).filter(r => r[0] && r[1] !== r[2])
    .map(([name, v, rest]) => [name, v > rest ? 'raised (level ' + v + ')' : 'lowered (level ' + v + ')']);
  return { stats: [{ title: '', rows: rows.length ? rows : [['All body numbers', 'unchanged']] }] };
}
/** The customize screen's own ratings (index.json bars: [label, value, max]; facts: [label, English, Japanese]). */
const RATING_TIPS = {
  robo: { DEF: 'Defense', DWN: 'Endurance: how hard it is to knock down', SPD: 'Speed on the ground', SKY: 'Air ability' },
  part: { ATK: 'Attack', SPD: 'Speed of the shot', HMG: 'Homing', RPD: 'Rapid fire', DWN: 'Down: how easily it knocks down', NUM: 'Number of projectiles' },
};
function showRatings(el, item, tips) {
  const bars = (item && item.bars) || [], facts = (item && item.facts) || [];
  el.hidden = !bars.length && !facts.length;
  el.replaceChildren();
  const add = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  for (const [name, value, max] of bars) {
    const row = add('div', 'rating'), bar = add('div', 'bar');
    for (let i = 0; i < max; i++) bar.append(add('i', i < value ? 'on' : ''));
    row.append(add('span', 'name', name), bar, add('span', 'num', value));
    row.title = `${tips[name] || name}: ${value} of ${max} on the game's customize screen`;
    el.append(row);
  }
  for (const [name, en, jp] of facts) {
    const row = add('div', 'rating fact');
    row.append(add('span', 'name', name), add('span', 'word', $('descJp').checked && jp ? jp : en));
    row.title = [tips[name], jp].filter(Boolean).join(' / ');
    el.append(row);
  }
}
function showStats(el, item) {
  const groups = item && item.stats;
  el.hidden = !groups || !groups.length;
  el.replaceChildren();
  if (el.hidden) return;
  const cell = (tag, text, tip) => { const c = document.createElement(tag); c.textContent = text; if (tip) c.title = tip; return c; };
  if (groups.length > 1) {
    const head = document.createElement('tr');
    head.append(cell('th', ''), ...groups.map(g => cell('th', g.title)));
    el.append(head);
  }
  const labels = [...new Set(groups.flatMap(g => g.rows.map(r => r[0])))];
  for (const name of labels) {
    const tr = document.createElement('tr');
    tr.append(cell('th', name, STAT_TIPS[name]), ...groups.map(g => {
      const r = g.rows.find(x => x[0] === name);
      return cell('td', r ? r[1] : '');
    }));
    el.append(tr);
  }
}

/** A robo's numbers from its record. Thirteen of them are stored as three values and the game picks between them
 *  by the level (0-200, 100 = no change) the equipped legs give that number; those cells are tinted when the
 *  legs move them. */
const ROBO_TIPS = {
  DWN: 'Down: knock-down build-up it takes before it falls', 'Damage taken': 'Scales the attack of every hit it takes',
  'Knock-back': 'Scales how far a hit pushes it', Stagger: 'Scales how long a hit holds it', 'Down time': 'Frames it stays down',
  'Run speed': 'Top speed on the ground', Acceleration: 'Speed gained per frame', Turning: 'Turn rate on the ground',
  'Jump power': 'Lift while the jump button is held', 'Jump time': 'Frames the jump can be held',
  'Air control': 'Steering while in the air', Landing: 'Landing recovery (scaled by the fall)', Gravity: 'Fall rate',
  'Air delay': 'Frames before an air dash or air jump starts', 'Air recovery': 'Recovery frames after an air dash or air jump',
  'Air jump height': 'Height of each air jump', 'Dash time': 'Frames an air dash lasts', 'Dash speed': 'Air dash speed',
  'Air jumps': 'Jumps it can make in the air', 'Air dashes': 'Dashes it can make in the air',
  'Dash angle': 'Degrees the air dash climbs (negative dives)', 'Charge attack': "The game's internal name for its charge attack",
  'Charge power': 'Attack of the charge attack; it always knocks down',
};
function legsValue([a, b, c], level) {
  return Math.trunc(level <= 100 ? a + (b - a) * level / 100 : b + (c - b) * (level - 100) / 100);
}
function showRoboStats(el, robo, legs) {
  const st = robo && robo.stats;
  el.hidden = !st;
  el.replaceChildren();
  if (!st) return;
  const row = (name, value, cls, tip) => {
    const tr = document.createElement('tr'), th = document.createElement('th'), td = document.createElement('td');
    th.textContent = name; th.title = ROBO_TIPS[name] || ''; td.textContent = value;
    if (cls) { td.className = cls; td.title = tip; }
    tr.append(th, td); el.append(tr);
  };
  for (const [name, value] of st.fixed) row(name, value);
  for (const [name, three, slot] of st.scaled) {
    const level = legsLevel(legs, slot);
    const v = legsValue(three, level), base = legsValue(three, restLevel(slot));
    row(name, v, v > base ? 'up' : v < base ? 'down' : '', `${base} with standard legs (range ${three[0]} to ${three[2]})`);
  }
  for (const [name, value] of st.tail) row(name, value);
}

const srgb = c => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

/** The game's materials. Slot 0 is the texture times the lighting. Slots 1-8 are two colours per slot, a dark one
 *  (the file's colour) and a light one (the colour pushed towards white by its k), blended by an environment-mapped
 *  shine texture and then lit (combiner (PRIM - ENV) * TEXEL0 + ENV, then * SHADE). The shine texture is the game's
 *  own (data/tex/shine.png: a quarter of a round highlight, mirrored), looked up as the game does: by the view-space
 *  normal's x and y, so surfaces facing the camera take the light tone. The blend is done on the stored (gamma)
 *  colour values, as the console does. */
const shineTex = { value: null };
function loadShine() {
  if (!index.shine) return;
  const t = texLoader.load('data/tex/' + index.shine + '?b=' + (index.build || 0));
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  shineTex.value = t;
}
/** Colour test: what a recolour may touch, worked out by tools\n64v2\robo_colours.py (data/tint.json, data/tint/*.png).
 *  Per model file: a mask for the picture (red = keep as it is, green = use the opposite hue) and a mode per colour
 *  slot (0 tint, 1 keep, 2 opposite hue). */
const tintData = fetch('data/tint.json').then(r => r.ok ? r.json() : {}).catch(() => ({}));
tintData.then(d => { tintInfo = d; });
const whiteTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
whiteTex.needsUpdate = true;
// Parts of a set that look alike once tinted are made darker (tint.json: dark)
const darks = {};
function darkOf(item) {
  if (!darks[item.file]) { const u = darks[item.file] = { value: 1 }; tintData.then(d => { if (d[item.file] && d[item.file].dark) u.value = d[item.file].dark; }); }
  return darks[item.file];
}
/** The mask is worked out from a robo's first face picture, so a spot that is white there (the white of an eye) is left
 *  open, and its other expressions, which have skin or an eyelid at that spot, were recoloured. An open spot that is
 *  shut in on all sides by protected picture, and has next to no colour in the first face picture (so closing it
 *  changes nothing there), is part of the face: close it. Open areas that reach the picture's edge (clothes, armour)
 *  and shut-in ones that do have colour (a marking meant to change) stay open. */
function fillMaskHoles(t, face, all) {      // all ("closeFace" in schemes.json): close every shut-in spot, coloured or not (Bit's red eyes)
  const im = t.image, w = im.width, h = im.height, cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
  const id = cx.getImageData(0, 0, w, h), px = id.data, out = new Uint8Array(w * h), q = [];
  const open = i => px[i * 4] < 128;
  for (let x = 0; x < w; x++) q.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) q.push(y * w, y * w + w - 1);
  while (q.length) {                    // open areas that reach the edge stay open, unless they are only a speck (a stray
    const s1 = q.pop();                 // few texels of skin at the edge that a mouth is mapped to: Lux)
    if (out[s1] || !open(s1)) continue;
    const comp = [], st = [s1];
    while (st.length) {
      const i = st.pop();
      if (out[i] || !open(i)) continue;
      out[i] = 1; comp.push(i);
      const x = i % w, y = (i - x) / w;
      if (x > 0) st.push(i - 1); if (x < w - 1) st.push(i + 1); if (y > 0) st.push(i - w); if (y < h - 1) st.push(i + w);
    }
    if (comp.length < 6) for (const i of comp) px[i * 4] = 255;
  }
  const fc = document.createElement('canvas'); fc.width = w; fc.height = h;
  const fx = fc.getContext('2d'); fx.drawImage(face, 0, 0, w, h);
  const fp = fx.getImageData(0, 0, w, h).data;
  const coloured = i => { const r = fp[i * 4] / 255, g = fp[i * 4 + 1] / 255, b = fp[i * 4 + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx - mn > 0.001 && (mx - mn) / (1 - Math.abs(mx + mn - 1)) > 0.25 && (mx + mn) / 2 > 0.04; };
  for (let s0 = 0; s0 < w * h; s0++) {
    if (!open(s0) || out[s0]) continue;
    const hole = [], st = [s0]; let col = 0;
    while (st.length) {
      const i = st.pop();
      if (out[i] || !open(i)) continue;
      out[i] = 2; hole.push(i); if (coloured(i)) col++;
      const x = i % w, y = (i - x) / w;
      if (x > 0) st.push(i - 1); if (x < w - 1) st.push(i + 1); if (y > 0) st.push(i - w); if (y < h - 1) st.push(i + w);
    }
    if (all || col <= hole.length * 0.15) for (const i of hole) px[i * 4] = 255;
  }
  cx.putImageData(id, 0, 0);
  t.image = cv; t.needsUpdate = true;
}
const NO_TINT = { value: new THREE.Vector3(0, 0, 0) };
function makeMaterial(src, item, kind, left, plain, grp) {
  const body = kind === 'robo', part = ['gun', 'bomb', 'pod', 'legs'].includes(kind), tu = plain ? NO_TINT : tints[kind] || NO_TINT, tb = plain ? NO_TINT : tintsB[kind] || NO_TINT;      // plain: the target keeps its own colours
  // on a two-colour robo, as in the port: the gun takes the chosen colour, the bomb the opposite, pod and legs none
  const partAlt = left ? 'uTwo' : '0.0', whole = false;      // on a two-colour robo the left side (the bomb, and the left copy of the pod and of the legs) takes the second colour
  const ex = src.userData || {};
  if (!ex.env) {
    const m = new THREE.MeshLambertMaterial({ map: loadTex(item.tex[0]), alphaTest: 0.5 });
    m.name = 'tex';
    if (body || part) {
      const mask = { value: body ? whiteTex : blackTex }, mainHue = { value: -1 }, keepT = { value: 0 }, keepR = { value: new THREE.Vector4(0, 0, 0, 0) }, shiftT = { value: new THREE.Vector2(0, 0) }, noMask = { value: 0 }, faceR = { value: new THREE.Vector4(0, 0, 0, 0) }, faceH = { value: new THREE.Vector2(0, 1) };
      if (body) { swapped.push({ name: item.name, slot: 'tex', grp, tex: keepT, rect: keepR, file: item.file, shiftT, noMask, faceR, faceH }); if (window.crSchemes) window.crSchemes(); }
      m.customProgramCacheKey = () => 'tint-tex-' + kind + (left ? 'L' : '');     // the shader text differs by these
      if (body) tintData.then(d => {
        const e = d[item.file];
        if (!e) return;
        mainHue.value = e.two ? -2 : e.main != null ? e.main : -1;
        const t = texLoader.load('data/' + e.mask + '?b=' + (index.build || 0), tm => { const fi = new Image(); fi.onload = () => fillMaskHoles(tm, fi, !!(schemes[item.name] && schemes[item.name].closeFace)); fi.src = 'data/tex/' + item.tex[0] + '?b=' + (index.build || 0); });
        t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
        mask.value = t;
      });
      m.onBeforeCompile = sh => {
        sh.uniforms.uTint = tu; sh.uniforms.uTintB = tb; sh.uniforms.uMain = mainHue; sh.uniforms.uShift = part ? NO_SHIFT : shiftU;
        sh.uniforms.uFace = mask; sh.uniforms.uKeepT = keepT; sh.uniforms.uKeepR = keepR; sh.uniforms.uShiftT = shiftT; sh.uniforms.uNoMask = noMask; sh.uniforms.uFaceR = faceR; sh.uniforms.uFaceH = faceH;
        sh.uniforms.uTwo = twoCol; sh.uniforms.uDeep = deepCol; sh.uniforms.uDark = darkOf(item); sh.uniforms.uFlip = flipCol;
        sh.fragmentShader = TINT_GLSL + 'vec3 crLight(vec3 c) { return mix(vec3(max(c.r, max(c.g, c.b))), c, 0.55); }\nuniform float uTwo;\nuniform float uKeepT;\nuniform vec4 uKeepR;\nuniform vec2 uShiftT;\nuniform float uNoMask;\nuniform vec4 uFaceR;\nuniform vec2 uFaceH;\nuniform sampler2D uFace;\n' + sh.fragmentShader.replace('#include <map_fragment>',
          `#include <map_fragment>
          {
            // only what the mask allows and what already has a colour: greys, whites and near-blacks stay as they are
            vec3 c0 = pow(diffuseColor.rgb, vec3(1.0 / 2.2));
            float mx = max(c0.r, max(c0.g, c0.b)), mn = min(c0.r, min(c0.g, c0.b));
            float sat = mx - mn < 0.001 ? 0.0 : (mx - mn) / (1.0 - abs(mx + mn - 1.0));
            vec4 fm = texture2D(uFace, vMapUv);
            float inR = step(uFaceR.x, fract(vMapUv.x)) * step(fract(vMapUv.x), uFaceR.z) * step(uFaceR.y, fract(vMapUv.y)) * step(fract(vMapUv.y), uFaceR.w) * (uFaceH.x <= uFaceH.y ? step(uFaceH.x, crHue(c0)) * step(crHue(c0), uFaceH.y) : max(step(uFaceH.x, crHue(c0)), step(crHue(c0), uFaceH.y)));      // inside a "faceRect" patch: recoloured despite the mask, pale blends included
            float k = mix(smoothstep(${part ? '0.06, 0.16' : '0.15, 0.35'}, sat), smoothstep(0.02, 0.08, sat), inR) * smoothstep(0.01, 0.04, (mx + mn) * 0.5) * (1.0 - step(0.5, fm.r) * (1.0 - max(uNoMask, inR))) * (1.0 - uKeepT) * (1.0 - step(uKeepR.x, fract(vMapUv.x)) * step(fract(vMapUv.x), uKeepR.z) * step(uKeepR.y, fract(vMapUv.y)) * step(fract(vMapUv.y), uKeepR.w))${whole ? ' * (1.0 - uTwo)' : ''};
            // a face picture that is recoloured: its palest tones are held back, or a pale yellow highlight turns into a white line
            vec3 c1 = uNoMask > 0.5 && uTint.z > 0.5 ? c0 * min(1.0, 0.55 / max((mx + mn) * 0.5, 0.001)) : c0;
            diffuseColor.rgb = pow(mix(c0, uShiftT.y > 0.5 ? (uTint.z > 0.5 ? (uShiftT.y > 1.5 ? crLight(crRot(c0, uTint.x - crHue(c0))) : crRot(c0, uTint.x - uShiftT.x)) : c0) : crColorize(c1, ${part ? partAlt : 'step(0.5, fm.g)'}, ${part ? partAlt : '(uMain < -1.5 ? step(0.5, fm.g) : crAcc(c0))'}), k), vec3(2.2));
          }`);
      };
    }
    return m;
  }
  const m = new THREE.MeshLambertMaterial({ color: srgb(ex.env) });
  m.name = src.name;
  const light = { value: srgb(ex.prim) }, mode = { value: 0 }, acc = { value: 0 }, from = { value: 0 };
  // k: how far the light tone is pushed towards white (light = colour + (255 - colour) * k)
  const kk = { value: Math.max(0, ...[0, 1, 2].map(i => ex.env[i] < 255 ? (ex.prim[i] - ex.env[i]) / (255 - ex.env[i]) : 0)) };
  m.customProgramCacheKey = () => 'tint-col-' + (body ? 'body' : part ? 'part' : '') + (left ? 'L' : '');   // the shader text differs by these
  if (body) tintData.then(d => { const e = d[item.file]; if (!e) return;
    if (e.slots[src.name] != null) mode.value = e.slots[src.name];
    // two-tone: is this slot's colour away from the body's main colour?
    const c = ex.env.map(v => v / 255), mx = Math.max(...c), mn = Math.min(...c), dd = mx - mn;
    if (e.two) acc.value = mode.value === 2 ? 1 : 0;
    else if (e.main != null && dd > 0.001 && dd / (1 - Math.abs(mx + mn - 1)) >= 0.12) {
      const h = 60 * (mx === c[0] ? ((c[1] - c[2]) / dd + 6) % 6 : mx === c[1] ? (c[2] - c[0]) / dd + 2 : (c[0] - c[1]) / dd + 4);
      acc.value = Math.abs((h - e.main + 540) % 360 - 180) > MAIN_REACH ? 1 : 0;
    }
    if (!e.two) { swapped.push({ name: item.name, file: item.file, from, slot: src.name, grp, acc, base: acc.value, mode, mode0: mode.value, env: ex.env.slice(0, 3) }); if (window.crSchemes) window.crSchemes(); } });
  m.onBeforeCompile = sh => {
    sh.uniforms.uLight = light;
    sh.uniforms.uShine = shine;
    sh.uniforms.uShineTex = shineTex;
    sh.uniforms.uTint = tu; sh.uniforms.uTintB = tb; sh.uniforms.uMain = NO_MAIN; sh.uniforms.uAcc = acc; sh.uniforms.uShift = body ? shiftU : NO_SHIFT;
    sh.uniforms.uMode = mode; sh.uniforms.uFrom = from;
    sh.uniforms.uK = kk;
    sh.uniforms.uTwo = twoCol; sh.uniforms.uDeep = deepCol; sh.uniforms.uDark = darkOf(item); sh.uniforms.uFlip = flipCol;
    sh.fragmentShader = (body || part ? TINT_GLSL : '') + 'uniform float uMode;\nuniform float uFrom;\nuniform float uAcc;\nuniform float uK;\nuniform float uTwo;\nuniform vec3 uLight;\nuniform float uShine;\nuniform sampler2D uShineTex;\n' + sh.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        vec3 vn = normalize(vNormal);
        #ifdef DOUBLE_SIDED
          vn *= faceDirection;
        #endif
        float h = texture2D(uShineTex, vn.xy + 1.0).r;
        vec3 e = pow(diffuseColor.rgb, vec3(1.0 / 2.2)), l = pow(uLight, vec3(1.0 / 2.2));
        // as the port does it: the slot's colour is recoloured, and its light tone made from that again (colour pushed towards white by k)
        // on a two-colour robo the parts keep their greys, and the pod and legs (one model for both sides) are left alone
        float emx = max(e.r, max(e.g, e.b)), emn = min(e.r, min(e.g, e.b));
        float esat = emx - emn < 0.001 ? 0.0 : (emx - emn) / (1.0 - abs(emx + emn - 1.0));
        ${body || part ? 'if (uMode > 2.5) { if (uTint.z > 0.5) { if (uMode > 9.5) { e = crRot(e, uTint.x - crHue(e)); e = e / max(max(e.r, max(e.g, e.b)), 0.001) * 0.6; l = e + (1.0 - e) * uK; } else if (uMode > 8.5) { e = crRot(e, uTint.x - crHue(e)); e = mix(vec3(0.9), e / max(max(e.r, max(e.g, e.b)), 0.001) * 0.9, 0.4); l = e + (1.0 - e) * uK; } else if (uMode > 7.5) { e = crRot(e, uTint.x - crHue(e)) * 0.6; l = e + (1.0 - e) * uK; } else if (uMode > 6.5) { e = crRot(e, uTint.x - crHue(e)); e = mix(vec3(max(e.r, max(e.g, e.b))), e, 0.55); l = e + (1.0 - e) * uK; } else if (uMode > 5.5) { e = crRot(e, uTint.x - uFrom); l = e + (1.0 - e) * uK; } else if (uMode > 4.5) { e = crRot(e, uTint.x - crHue(e)); l = e + (1.0 - e) * uK; } else { e = vec3(0.88); l = vec3(1.0); } } } else { ' : ''}
        ${body || part ? 'float al = ' + (part ? partAlt : 'step(1.5, uMode)') + '; float ac = ' + (part ? partAlt : 'uAcc') + '; if ((uTint.z > 0.5 || (ac > 0.5 && uTintB.z > 0.5 && uTintB.z < 1.5)) && !(ac > 0.5 && uTintB.z > 1.5) && (uMode < 0.5 || uMode > 1.5)' + (part ? ' && !(uTwo > 0.5 && (' + (whole ? 'true' : 'esat < 0.2') + '))' : '') + ') { e = crColorize(e, al, ac); l = e + (1.0 - e) * uK * ((uDeep > 2.5 ? false : uDeep > 1.5 ? al > 0.5 : (uDeep > 0.5 && al < 0.5)) ? 0.5 : 1.0) * uDark; } }' : ''}
        vec3 g = mix(e, l, h * uShine);
        diffuseColor.rgb = pow(g, vec3(2.2));
      }`);
  };
  return m;
}

/** One model file on the robo: the file as stored, plus a mirrored copy of the pieces that exist on both sides. */
async function build(kind, item, plain) {
  const g = await loadGlb(item.file);
  const mats = new Map();
  const dress = (o, left) => o.traverse(n => {
    if (!n.isMesh) return;
    // one material per piece of the model (g0, g1, ...), so the table can tell a colour on the head from the same colour on the body
    const grp = ((n.name || '').match(/^g\d+/) || (n.parent && n.parent.name || '').match(/^g\d+/) || [''])[0];
    const key = (left ? 'L' : '') + grp + n.material.uuid;      // the left side's own materials, for two-colour robos
    if (!mats.has(key)) mats.set(key, makeMaterial(n.material, item, kind, left, plain, grp));
    n.material = mats.get(key);
    n.frustumCulled = false;
  });
  const objects = [], mixers = [], actions = [];
  const add = (o, left) => {
    dress(o, left || kind === 'bomb');
    markPoints(o);
    objects.push(o);
    if (g.animations.length) {
      const mx = new THREE.AnimationMixer(o);
      const a = mx.clipAction(g.animations[0]);
      a.setLoop(THREE.LoopOnce);
      a.clampWhenFinished = true;
      a.play();
      mixers.push(mx);
      actions.push(a);
    }
  };
  g.scene.traverse(n => { if (/^g\d+$/.test(n.name)) n.userData.rest = n.position.toArray(); });
  add(g.scene.clone(true));
  const sides = MIRROR[kind];
  if (sides) {
    const copy = g.scene.clone(true);
    const model = copy.children[0];
    for (const c of [...model.children]) if (!sides.includes(c.name)) model.remove(c);
    const flip = new THREE.Group();
    flip.scale.x = -1;
    flip.add(copy);
    add(flip, kind !== 'robo');
  }
  return { item, objects, mixers, actions, mats: [...mats.values()], clip: g.animations[0] || null };
}

/**
 * Body types. Every piece is modelled at the Hero's size; the game scales each one by its bone's triple from the body-type
 * table (along the bone, depth, width) and hangs the parts on the scaled skeleton. A robo file already stores its own
 * type's joint positions, so the body pieces only need their scale; the parts are moved from the Hero's joints to this
 * robo's, with their offsets stretched by the bone they hang from.
 */
const HERO = { torso: [0, 550, 0], shoulder: [-160, 720, 0], hip: [-60, 490, 0] };
const BODY_BONES = ['pelvis', 'torso', 'head', 'upper_arm', 'thigh'];
function fit() {
  const robo = equipped.robo;
  const type = index.types[robo ? robo.item.type : 0];
  const tri = k => new THREE.Vector3(...type.scale[k]);
  const each = (e, name, fn) => { for (const o of e.objects) { const n = o.getObjectByName(name); if (n) fn(n); } };
  if (robo) BODY_BONES.forEach((b, k) => each(robo, 'g' + k, n => n.scale.copy(tri(b))));
  const joint = (name, hero) => {
    const n = robo && robo.objects[0].getObjectByName(name);
    return { p: n ? n.position.clone() : new THREE.Vector3(...hero), from: new THREE.Vector3(...hero) };
  };
  // n hangs from a bone: its offset from the bone's Hero joint, in the piece's own axes, is stretched and re-based
  const hang = (n, bone, stretch, own, side = 1) => {
    const q = n.quaternion, inv = q.clone().invert();
    const from = bone.from.clone(), to = bone.p.clone();
    from.x *= side; to.x *= side;
    const rest = new THREE.Vector3(...n.userData.rest);
    const off = rest.clone().sub(from).applyQuaternion(inv).multiply(stretch).applyQuaternion(q);
    n.position.copy(to).add(off);
    n.scale.copy(own);
    return { p: n.position.clone(), from: rest };
  };
  const one = new THREE.Vector3(1, 1, 1);
  const arm = joint('g3', HERO.shoulder), leg = joint('g4', HERO.hip), torso = joint('g1', HERO.torso);
  for (const [kind, side] of [['gun', 1], ['bomb', -1]]) {
    const e = equipped[kind];
    if (!e) continue;
    each(e, 'g0', n => hang(n, arm, tri('upper_arm'), tri('forearm'), side));
    each(e, 'g1', n => hang(n, arm, one, tri('shoulder'), side));
  }
  if (equipped.legs) for (const o of equipped.legs.objects) {
    const shin = o.getObjectByName('g0'), foot = o.getObjectByName('g1');
    if (!shin) continue;
    const knee = hang(shin, leg, tri('thigh'), tri('shin'));
    if (foot) hang(foot, knee, tri('shin'), tri('foot'));
  }
  if (equipped.pod) {
    const h = index.types[0].pod, t = type.pod;
    const stretch = tri('torso').multiply(new THREE.Vector3(t[0] / h[0], t[1] / h[1], t[2] / h[2]));
    each(equipped.pod, 'g0', n => hang(n, torso, stretch, tri('pod')));
  }
}

// ---- robo motions --------------------------------------------------------------------------------------
// Which bone of the game's pose carries each piece: per model kind, for the file's own pieces and for the second copy
// of the two-sided ones. The second copy is the same mesh on the left bone with its width axis negated.
const RIG = {
  robo: [{ g0: 'pelvis', g1: 'torso', g2: 'head', g3: 'upper_arm_r', g4: 'thigh_r' }, { g3: 'upper_arm_l', g4: 'thigh_l' }],
  legs: [{ g0: 'shin_r', g1: 'foot_r' }, { g0: 'shin_l', g1: 'foot_l' }],
  gun: [{ g0: 'forearm_r', g1: 'shoulder_r' }],
  bomb: [{ g0: 'forearm_l', g1: 'shoulder_l' }],
  pod: [{ g0: 'pod_r' }, { g0: 'pod_l' }],
};
const motion = { data: undefined, f: 0, held: 0, playing: true, files: new Map(), scales: new Map() };
const motionFrames = () => (motion.data ? motion.data.frames : 0);

async function setMotion(id) {
  const item = index.motions.find(m => m.id === id);
  state.motion = item ? id : -1;
  if (item && !motion.files.has(id)) {
    motion.files.set(id, await fetch(`data/${item.file}?v=${index.build || 0}`).then(r => r.json()));
  }
  if (state.motion !== id && item) return;   // another motion was picked while this one loaded
  motion.data = item ? motion.files.get(id) : null;
  motion.f = motion.held = 0;
  posed();
}

/** Put every piece where the current motion frame has its bone, or back in the stored rest pose. */
function posed() {
  const act = actionPose && motion.files.get(actionPose.id);     // a jump or a shot poses the robo over the picked motion
  const m = act || motion.data;
  const at = act ? actionPose.f : motion.f;
  poseSet(equipped, m, at, equipped.robo ? equipped.robo.item.type : 0);
  if (!m) fit();
}
/** The same for any set of built models (the robo's, or the target's). */
function poseSet(set, m, at, ti) {
  let B = null;
  if (m) {
    const t = index.types[ti].raw;
    if (!motion.scales.has(ti)) motion.scales.set(ti, scales(t));
    const list = bones(m, Math.min(at, m.frames), t, motion.scales.get(ti));
    B = Object.fromEntries(BONES.map((b, i) => [b, list[i]]));
  }
  for (const [kind, e] of Object.entries(set)) {
    if (!e) continue;
    e.objects.forEach((o, i) => {
      if (i === 1) o.scale.x = m ? 1 : -1;
      for (const [name, bone] of Object.entries(RIG[kind][i] || {})) {
        const n = o.getObjectByName(name);
        if (!n) continue;
        n.matrixAutoUpdate = !m;
        if (!m) continue;
        const [a, b, c, p] = B[bone], z = i === 1 && kind !== 'pod' ? -1 : 1;
        n.matrix.set(a[0], b[0], c[0] * z, p[0], a[1], b[1], c[1] * z, p[1], a[2], b[2], c[2] * z, p[2], 0, 0, 0, 1);
        n.matrixWorldNeedsUpdate = true;
      }
    });
  }
}

// ---- the target: the game's Deku with its own parts, drawn as a wireframe and posed by battle.js ------------
// (as the Battle Revolution viewer does with Oil Can and the Can parts)
const targetMat = new THREE.MeshBasicMaterial({ color: 0x19e0d2, wireframe: true, transparent: true, opacity: 0.6,
  clippingPlanes: [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)] });      // cut off at the floor while it sinks and rises
renderer.localClippingEnabled = true;
const TARGET_MOTIONS = ['idle', 'land', 'hit_front', 'hit_back', 'power_up'];
const targetRig = new THREE.Group();
targetRig.userData.jet = true;      // kept out of the camera framing
targetRig.userData.mat = targetMat;
let targetSet = null, dekuRobo = null;
async function loadTarget() {
  if (!dekuRobo) return;
  const set = { robo: await build('robo', dekuRobo, true) };
  for (const k of SLOTS) {
    const it = index[k].find(p => p.jp.includes('デク'));
    if (it) set[k] = await build(k, it, true);
  }
  if (!dekuRobo.motions) return;
  for (const key of TARGET_MOTIONS) {
    const id = dekuRobo.motions[key], item = index.motions.find(x => x.id === id);
    if (item && !motion.files.has(id)) motion.files.set(id, await fetch(`data/${item.file}?v=${index.build || 0}`).then(r => r.json()));
  }
  for (const e of Object.values(set)) for (const o of e.objects) {
    o.traverse(n => { if (n.userData.point) n.visible = false; if (n.isMesh) { n.material = targetMat; n.frustumCulled = false; } });
    targetRig.add(o);
  }
  targetSet = set;
  targetPose('idle', 0);
}
function targetPose(key, frame) {
  const m = targetSet && motion.files.get(dekuRobo.motions[key]);
  if (m) poseSet(targetSet, m, frame, dekuRobo.type);
}
// The charge attack's look: every piece of the robo drawn in one see-through red while it lasts, then a red glow that fades.
const chargeMat = new THREE.MeshLambertMaterial({ color: 0xc81a1a, emissive: 0x5a0808, transparent: true, opacity: 0.6 });
function glow(k, solid) {
  if (!solid && !k && !glow.on) return;
  glow.on = solid || k > 0;
  const walk = (n, f) => { if (n.userData.jet || n.userData.point) return; f(n); for (const c of n.children) walk(c, f); };
  for (const e of Object.values(equipped)) {
    if (!e) continue;
    for (const o of e.objects) walk(o, n => {
      if (!n.isMesh) return;
      if (solid) { if (!n.userData.own) { n.userData.own = n.material; n.material = chargeMat; } }
      else if (n.userData.own) { n.material = n.userData.own; n.userData.own = null; }
    });
    for (const m of e.mats) if (m.emissive) m.emissive.setRGB(0.5 * k, 0.02 * k, 0.02 * k);
  }
}

/** Named points (pt_NSHOT, pt_BOOST0, ...): a small marker each, shown by View > Named points. */
function markPoints(o) {
  const geo = markPoints.geo || (markPoints.geo = new THREE.OctahedronGeometry(12));
  const mat = markPoints.mat || (markPoints.mat = new THREE.MeshBasicMaterial({ color: 0x19e0d2, depthTest: false }));
  o.traverse(n => {
    if (!n.name.startsWith('pt_') || n.userData.marked) return;
    n.userData.marked = true;
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 10;
    m.userData.point = true;
    m.visible = view.points;
    n.add(m);
  });
}

function applyView() {
  for (const e of Object.values(equipped)) {
    if (!e) continue;
    for (const m of e.mats) m.wireframe = view.wire;
    for (const o of e.objects) o.traverse(n => { if (n.userData.point) n.visible = view.points; });
  }
}

function unequip(kind) {
  const e = equipped[kind];
  if (!e) return;
  for (const o of e.objects) rig.remove(o);
  for (const m of e.mats) m.dispose();
  equipped[kind] = null;
}

async function equip(kind, id) {
  const item = id == null || id < 0 ? null : index[kind].find(p => p.id === id);
  if (!item) { unequip(kind); posed(); return; }
  preloadLaunched(kind, item);
  const e = await build(kind, item);
  unequip(kind);
  equipped[kind] = e;
  for (const o of e.objects) rig.add(o);
  if (kind === 'robo') { setFace(state.face); battle.reset(); prepareActions(); }
  posed();
  applyView();
  // a newly loaded model plays its parts' clips once, from the start
  setFrame(0);
  $('animFrame').value = 0;
  anim.playing = animEnd() > 0;
  $('animPlay').textContent = anim.playing ? 'Pause' : 'Play';
}

function setFace(k) {
  const e = equipped.robo;
  if (!e) return;
  state.face = Math.min(Math.max(-1, k | 0), e.item.tex.length - 1);
  e.item.tex.forEach(loadTex);      // all of them now, so a change of face never waits for a file
  showFace();
}

/** The robo's expression. state.face is a fixed frame, or -1 for the game's own choice (read from its code):
 *  - the menu screens blink: every BLINK_TICKS ticks (30 a second) a 1 in BLINK_ODDS roll closes the eyes (frame 1)
 *    until the next roll, else they are open (frame 0);
 *  - a battle does not blink: frame 0, but frame 3 while hit, burned by magma or defeated, and frame 2 once a win
 *    pose has played to its end (the game holds that last frame).
 *  The viewer blinks in the idle stances and the rest pose, and uses the battle's rule everywhere else. */
const BLINK_TICKS = 16, BLINK_ODDS = 6;
const HURT_KEYS = ['hit_front', 'hit_front_wall', 'hit_back', 'hit_back_wall', 'magma', 'defeat'];
const WIN_KEYS = ['win1', 'win2', 'win3'];
const WIN_HOLD = 2;                 // seconds a looping win pose rests on its last frame (the viewer's number)
const blink = { t: 0, shut: false };
/** True if the motion is any robo's motion for one of the actions (so it also works for one picked from the full list). */
const motionIs = (id, keys) => index.robo.some(r => r.motions && keys.some(k => r.motions[k] === id));
function autoFace() {
  if (battle.active) return 0;
  if (motionIs(state.motion, HURT_KEYS)) return 3;
  if (motionIs(state.motion, WIN_KEYS)) return motion.f >= motionFrames() ? 2 : 0;
  return (state.motion < 0 || motionIs(state.motion, ['idle'])) && blink.shut ? 1 : 0;
}
function showFace() {
  const e = equipped.robo;
  if (!e) return;
  const want = state.face < 0 ? autoFace() : state.face;
  const tex = loadTex(e.item.tex[Math.min(want, e.item.tex.length - 1)]);
  for (const m of e.mats) if (m.name === 'tex' && m.map !== tex) m.map = tex;
}
function tickFace(dt) {
  blink.t += dt * fps();
  if (blink.t >= BLINK_TICKS) {
    blink.t %= BLINK_TICKS;
    blink.shut = Math.floor(Math.random() * BLINK_ODDS) === 0;
  }
  showFace();
}

// ---- part animation --------------------------------------------------------------------------------
const anim = { playing: false, t: 0 };
const fps = () => index.fps || 30;
function animEnd() {
  let end = 0;
  for (const e of Object.values(equipped)) if (e && e.clip) end = Math.max(end, e.clip.duration);
  return end;
}
function setFrame(f) {
  anim.t = f / fps();
  for (const e of Object.values(equipped)) {
    if (!e) continue;
    e.mixers.forEach((mx, i) => { e.actions[i].paused = false; mx.setTime(Math.min(anim.t, e.clip.duration)); });
  }
}

// ---- camera ----------------------------------------------------------------------------------------
const _part = new THREE.Box3();
function bounds() {
  const box = new THREE.Box3();
  rig.updateMatrixWorld(true);
  // the robo and its parts only: hidden pieces (the jet flames under the legs) would stretch the box
  const walk = n => {
    if (!n.visible || n.userData.jet) return;
    if (n.isMesh && !n.userData.point) {       // this mesh alone: expandByObject would take its hidden children too
      if (!n.geometry.boundingBox) n.geometry.computeBoundingBox();
      box.union(_part.copy(n.geometry.boundingBox).applyMatrix4(n.matrixWorld));
    }
    n.children.forEach(walk);
  };
  walk(rig);
  return box;
}

/** Frame the robo from dir; with no dir, from where the camera already looks (Recenter). */
function frame(dir = [0.35, 0.15, 1]) {
  if (dir === null) dir = camera.position.clone().sub(controls.target).toArray();
  const box = bounds();
  if (box.isEmpty()) return;
  box.min.y = Math.min(box.min.y, 0);
  const c = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).length();
  camera.position.copy(c).add(new THREE.Vector3(...dir).normalize().multiplyScalar(size * 1.6));
  controls.target.copy(c);
  camera.near = size / 100;
  camera.far = size * 50;
  camera.updateProjectionMatrix();
}

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}

let booted = false, loadHold = 0, loadTimer = 0;
/** "Loading..." covers the stage at start-up. After that a swap usually takes a frame or two, so the cover (and the
 *  dimmed panels) only appear when a load is still running after LOAD_COVER_MS: no flash on every part change. */
const LOAD_COVER_MS = 350;
function setLoading(on) {
  loadHold = Math.max(0, loadHold + (on ? 1 : -1));
  const show = !booted || loadHold > 0;
  const cover = v => { $('loading').hidden = !v; document.body.classList.toggle('loading', v && booted); };
  clearTimeout(loadTimer);
  if (show && booted) loadTimer = setTimeout(() => cover(loadHold > 0), LOAD_COVER_MS);
  else cover(show);
}

/** How fast the game plays the walk and run clips: it advances them by ground speed, not by time. Each frame the
 *  clip moves on by speed / leg length x 0.035 seconds (x 0.18 once that passes 0.1, which is also where walk
 *  turns into run), with speed = stick x the Run speed number x 0.1 and leg length from the body type's bone
 *  scales. Run is shown at full stick; walk at a third of the stick, capped where the game would switch to run. */
let motionKey = null;      // the action picked in the motion list (its key in index.actions), when the motion was picked there
const RUN_KEYS = ['run', 'aim_run', 'aim_run_back', 'alert_run', 'alert_run_back'];
const WALK_KEYS = ['walk', 'aim_walk', 'aim_walk_back'];
const WALK_STICK = 1 / 3;
function gait() {
  const r = index.robo.find(x => x.id === state.robo);
  if (!r || !r.stats || !r.motions) return null;
  // by the action picked in the list when it is known: one clip can serve several actions (Jameson has a single
  // clip for all of them, forward and backward alike)
  const picked = motionKey && r.motions[motionKey] === state.motion ? motionKey : null;
  const is = keys => picked ? keys.includes(picked) : keys.some(k => r.motions[k] === state.motion);
  const run = is(RUN_KEYS);
  if (!run && !is(WALK_KEYS)) return null;
  const row = r.stats.scaled.find(x => x[0] === 'Run speed');
  const legs = index.legs.find(x => x.id === state.legs);
  const top = legsValue(row[1], legsLevel(legs, row[2])) * 0.1;
  const t = index.types[r.type].raw;
  const legLength = (60 * t[0] + 200 * t[18] + 210 * t[21] + 80 * t[21] * t[25]) / 550;
  const walkTop = 0.1 * legLength / 0.035;                     // the fastest speed that still walks
  const speed = run ? top : Math.min(top * WALK_STICK, walkTop);
  const step = speed / legLength * 0.035;                      // seconds of clip per game frame
  const back = is(['aim_walk_back', 'aim_run_back', 'alert_run_back']);
  return { speed: back ? -speed : speed, rate: (run ? Math.max(step, 0.1) * 0.18 : step) * fps() };
}
const motionRate = () => { const g = gait(); return g ? g.rate : 1; };
/** World units a frame the robo covers along its facing in the picked motion (0 unless it is a walk or a run). */
const groundSpeed = () => { const g = gait(); return g ? g.speed : 0; };
window.crCam = (az, el, k = 1) => {      // test aid: the camera at az / el degrees round the point it looks at, k times as far
  const d = camera.position.distanceTo(controls.target) * k, a = az * Math.PI / 180, e = el * Math.PI / 180;
  camera.position.set(controls.target.x + d * Math.sin(a) * Math.cos(e), controls.target.y + d * Math.sin(e), controls.target.z + d * Math.cos(a) * Math.cos(e));
  controls.update();
};
window.crBg = hex => scene.background.set(hex);      // test aid: the backdrop colour
window.crGait = () => gait();      // test aid: the speed and clip rate of the picked motion

// ---- actions: jump, air move, fire, bomb, pod (battle.js) ----------------------------------------------
let actionPose = null;
const ACTION_KEYS = ['jump', 'land', 'land_long', 'double_jump', 'air_dash', 'gun', 'gun_recover', 'gun_jump', 'gun_jump_recover',
  'bomb', 'bomb_jump', 'cannon', 'cannon_jump', 'attack'];
const currentRobo = () => index.robo.find(x => x.id === state.robo);
function motionFile(id) {
  const item = index.motions.find(m => m.id === id);
  if (!item || motion.files.has(id) || motionFile.busy.has(id)) return;
  motionFile.busy.add(id);
  fetch(`data/${item.file}?v=${index.build || 0}`).then(r => r.json()).then(j => motion.files.set(id, j));
}
motionFile.busy = new Set();
const battle = new Battle({
  scene, rig, camera, glow, targetPose,
  targetBody: () => (dekuRobo && dekuRobo.stats ? dekuRobo.stats.react : null),
  target: () => (targetSet ? targetRig : null),
  // scene units per world unit: ten model units (the model's own scale comes from its file)
  unit() {
    const e = equipped.robo, v = new THREE.Vector3(1, 1, 1);
    const g0 = e && e.objects[0].getObjectByName('g0');
    if (g0 && g0.parent) g0.parent.getWorldScale(v);
    return 10 * Math.abs(v.y);
  },
  numbers() {
    const r = currentRobo();
    if (!r || !r.stats) return null;
    const legs = index.legs.find(x => x.id === state.legs), out = {};
    for (const [k, v] of [...r.stats.fixed, ...r.stats.tail]) out[k] = v;
    for (const [k, three, slot] of r.stats.scaled) out[k] = legsValue(three, legsLevel(legs, slot));
    out.gun_recovery = r.stats.gun_recovery;
    return out;
  },
  part: kind => (equipped[kind] ? equipped[kind].item : null),
  point(kind, name) {
    const e = equipped[kind], n = e && e.objects[0].getObjectByName('pt_' + name);
    return n ? n.getWorldPosition(new THREE.Vector3()) : null;
  },
  // the legs' BOOST points (both legs) and the flame the equipped legs name
  jetNodes() {
    const out = [];
    if (equipped.legs) for (const o of equipped.legs.objects) o.traverse(n => { if (/^pt_BOOST\d/.test(n.name)) out.push(n); });
    return out;
  },
  jet() { const l = equipped.legs && equipped.legs.item; return l && index.jets && l.jet !== undefined ? index.jets[l.jet] : null; },
  charge() {
    const r = currentRobo(), c = r && r.stats && r.stats.charge;
    if (!c) return null;
    const row = r.stats.tail.find(x => x[0] === 'Charge attack');
    return { ...c, name: row ? String(row[1]).replace(/ \(.*\)$/, '') : 'Charge attack' };
  },
  podNodes: () => (equipped.pod ? equipped.pod.objects.map(o => o.getObjectByName('g0')).filter(Boolean) : []),
  // what the weapons launch: a shot or blast effect (data/fx), or a fresh copy of a launched pod's model; null
  // until its file has loaded (equipping a part starts the loading)
  effect: (kind, i) => loadFx(kind, i),
  hide(on) { rig.visible = !on; },
  podShot(i) {
    const g = loadPodshot(i);
    if (!g) return null;
    const item = index.podshots[i], mats = new Map(), object = g.scene.clone(true);
    object.traverse(n => {
      if (!n.isMesh) return;
      if (!mats.has(n.material)) mats.set(n.material, makeMaterial(n.material, item));
      n.material = mats.get(n.material);
      n.frustumCulled = false;
    });
    object.userData.jet = true;      // kept out of the camera framing
    const clip = g.animations[0] || null, mixer = clip ? new THREE.AnimationMixer(object) : null;
    if (mixer) mixer.clipAction(clip).play();
    const model = object.children[0];
    return { object, mixer, duration: clip ? clip.duration : 0, modelScale: model ? model.scale.y : 1,
      dispose() { for (const m of mats.values()) m.dispose(); } };
  },
  pose(key, f) {
    const r = currentRobo(), id = key && r && r.motions ? r.motions[key] : undefined;
    if (id === undefined) { if (actionPose) { actionPose = null; posed(); } return; }
    motionFile(id);
    actionPose = { id, f };
    posed();
  },
  say(text) { $('fireLabel').textContent = text; $('fireLabel').hidden = !text; },
});
function prepareActions() {
  const r = currentRobo();
  if (r && r.motions) for (const k of ACTION_KEYS) if (r.motions[k] !== undefined) motionFile(r.motions[k]);
}
/** Frame the robo and the target from the side. */
function targetCam() {
  battle.aim();
  const a = rig.position.clone(), b = battle.scenePos(battle.targetPos());      // the target's spot, shown or not
  const mid = a.clone().add(b).multiplyScalar(0.5); mid.y = b.y * 1.4;
  const span = a.distanceTo(b) + 250 * battle.u();
  controls.target.copy(mid);
  const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);   // half the view's width angle
  camera.position.copy(mid).add(new THREE.Vector3(1, 0.25, 0).normalize().multiplyScalar(span / 2 / Math.tan(half) * 1.1));
  camera.near = span / 200; camera.far = span * 40;
  camera.updateProjectionMatrix();
}

const lastRig = new THREE.Vector3();
const clock = new THREE.Clock();
function loop() {
  const dt = Math.min(clock.getDelta(), 0.1);
  resize();
  if (booted && loadHold === 0) {
    if (anim.playing) {
      const end = animEnd();
      let t = anim.t + dt;
      if (t >= end) {
        t = end; anim.playing = false; $('animPlay').textContent = 'Play';
      }
      $('animFrame').value = t * fps();
      setFrame(t * fps());
    }
    if (motion.playing && motionFrames() > 0) {
      let f = motion.f + dt * fps() * motionRate();
      if (f >= motionFrames()) {
        const rest = motionIs(state.motion, WIN_KEYS) ? WIN_HOLD : 0;
        motion.held += dt;
        if ($('motionLoop').checked && motion.held < rest) f = motionFrames();
        else if ($('motionLoop').checked) { f %= motionFrames(); motion.held = 0; }
        else { f = motionFrames(); motion.playing = false; $('motionPlay').textContent = 'Play'; }
      }
      motion.f = f;
      $('motionFrame').value = f;
      posed();
    }
    battle.update(dt);
    tickFace(dt);
    // the camera travels with the robo (jump, air dash), keeping the angle and distance the user set
    const moved = rig.position.clone().sub(lastRig);
    lastRig.copy(rig.position);
    if (moved.lengthSq() > 0) { camera.position.add(moved); controls.target.add(moved); }
    // the floor: under the robo, scrolled back by the ground it covers while a walk or run plays
    const pace = !battle.active && motion.playing ? groundSpeed() : 0;
    gridScroll.z = (gridScroll.z - pace * fps() * dt * battle.u()) % GRID_CELL;
    floorCentre.value.set(rig.position.x, rig.position.z);
    grid.position.x = Math.round(rig.position.x / GRID_CELL) * GRID_CELL;
    grid.position.z = Math.round(rig.position.z / GRID_CELL) * GRID_CELL + gridScroll.z;
    if ($('optSpin').checked) rig.rotation.y += dt * 0.6;
    controls.update();
    renderer.render(scene, camera);
  }
  requestAnimationFrame(loop);
}

// ---- UI ---------------------------------------------------------------------------------------------
// The game's "illegal" flag: a warning sign after the name, as in the Battle Revolution viewer (U+26A0 + emoji
// presentation, since an <option> can hold only text).
const ILLEGAL_MARK = '\u26A0\uFE0F';
const ILLEGAL_TIP = 'Illegal part';
// The Deku gun, bomb, pod and legs are kept off the lists for now (Raven, 2026-12-12); a saved loadout or link
// that names one still loads it.
const shown = p => !/^(#.)?デク(ガン|ボム|ポッド|レッグ)$/.test(p.jp);
const label = p => p.name + (p.tags.includes('illegal') ? ' ' + ILLEGAL_MARK : '') + (p.tags.includes('trial') ? ' (trial)' : '');

function fillSelects() {
  // the game's robo types (Shining Fighter, Metal Grappler, ...) in the body-type table's order; the robo list
  // under it holds the robos of the chosen type (syncUi)
  $('sel-type').innerHTML = index.types.map((t, i) => (i < 12 && index.robo.some(r => r.type === i) ?
    `<option value="${i}" title="${t.type_jp}">${t.type}</option>` : '')).join('') + `<option value="${OTHERS}" title="その他">Others</option>`;
  for (const s of SLOTS) {
    $('sel-' + s).innerHTML = '<option value="-1">None</option>' +
      index[s].filter(shown).map(p => `<option value="${p.id}"${p.tags.includes('illegal') ? ` title="${ILLEGAL_TIP}"` : ''}>${label(p)}</option>`).join('');
  }
}

/** The motion list: the motions the game gives this robo, grouped by action, then (optionally) all of them. */
function fillMotions() {
  const r = index.robo.find(x => x.id === state.robo);
  const byId = new Map(index.motions.map(m => [m.id, m]));
  let html = '<option value="-1">Rest pose (as stored)</option>';
  const groups = [...new Set(index.actions.map(a => a.group))];
  for (const g of r ? groups : []) {
    html += `<optgroup label="${g}">` + index.actions.filter(a => a.group === g && byId.has(r.motions[a.key])).map(a => {      // a robo may lack a motion (Kaiser Head)
      const m = byId.get(r.motions[a.key]);
      return `<option value="${m.id}" data-key="${a.key}" title="${m.name}: ${m.jp}">${a.name.replace(/ \(.*\)$/, '')}</option>`;
    }).join('') + '</optgroup>';
  }
  const mine = new Set(r ? Object.values(r.motions) : []);
  if ($('motionAll').checked || !mine.has(state.motion)) {
    const rest = index.motions.filter(m => $('motionAll').checked || m.id === state.motion);
    html += `<optgroup label="${$('motionAll').checked ? `All ${index.motions.length} motions` : 'Other robos'}">` +
      rest.map(m => `<option value="${m.id}" title="${m.jp}">${m.id} ${m.name}</option>`).join('') + '</optgroup>';
  }
  $('sel-motion').innerHTML = html;
}

/** A ROM name for display: without its #I / #Y mark, the type letter spaced, and the geta mark (which the game's
 *  font draws as the roman numeral in "Ray II") as that numeral. */
// The game's robo list ends with a page called "Others" for the robos that have a type to themselves (Chick Robo,
// Bayonet, Majel, Ray II Dark, in that order). Jameson, which the game does not offer, is put there too.
const OTHERS = 99, OTHERS_ORDER = ['Chick Robo', 'Bayonet', 'Majel', 'Ray II Dark', 'Jameson'];
const pageOf = r => r.type >= 12 ? OTHERS : r.type;
const shownJp = jp => jp.replace(/^#[ITY]/, '').replace(/#(.)$/, ' $1').replace('〓', 'Ⅱ');
function syncUi() {
  const cur = index.robo.find(x => x.id === state.robo);
  tintData.then(d => { twoCol.value = cur && d[cur.file] && d[cur.file].two ? 1 : 0; if (window.crSetTint) window.crSetTint(); });
  $('sel-type').value = cur ? pageOf(cur) : 0;
  $('sel-robo').innerHTML = index.robo.filter(x => !cur || pageOf(x) === pageOf(cur))
    .sort((a, b) => pageOf(a) === OTHERS ? OTHERS_ORDER.indexOf(a.name) - OTHERS_ORDER.indexOf(b.name) : 0)
    .map(x => `<option value="${x.id}">${x.name}</option>`).join('');
  $('sel-robo').value = state.robo;
  for (const s of SLOTS) $('sel-' + s).value = state[s];
  const r = index.robo.find(x => x.id === state.robo);
  const ty = r && index.types[r.type];
  $('typeJp').textContent = r ? ty.type_jp : '';
  $('roboJp').textContent = r ? shownJp(r.jp) : '';
  $('faceSel').innerHTML = '<option value="-1">Automatic</option>' + (r ? r.tex : []).map((_, i) => `<option value="${i}">Face ${i + 1}</option>`).join('');
  $('faceSel').value = state.face;
  showRatings($('roboRatings'), r, RATING_TIPS.robo);
  showDesc($('roboDesc'), r);

  const dp = index[descSlot].find(x => x.id === state[descSlot]);
  $('partDescTitle').textContent = dp ? label(dp) : descSlot[0].toUpperCase() + descSlot.slice(1) + ': none';
  showRatings($('partRatings'), dp, RATING_TIPS.part);
  showDesc($('partDesc'), dp);
  // the Stats panel shows one table at a time: the body's, or one part's
  const legs = index.legs.find(x => x.id === state.legs);
  const sp = statSlot === 'robo' ? r : index[statSlot].find(x => x.id === state[statSlot]);
  const kind = statSlot === 'robo' ? 'Body' : statSlot[0].toUpperCase() + statSlot.slice(1);
  const jp = sp ? shownJp(sp.jp) : 'なし';
  $('statTitle').textContent = (sp ? label(sp) : kind + ': none') + ' (' + jp + ')';
  showRoboStats($('roboStats'), statSlot === 'robo' ? r : null, legs);
  showStats($('partStats'), statSlot === 'robo' ? null : statSlot === 'legs' ? legsStats(sp) : sp);
  for (const k of SLOTS) {
    const p = index[k].find(x => x.id === state[k]);
    $('jp-' + k).textContent = p ? shownJp(p.jp) : 'なし';
  }
  fillMotions();
  { const sm = $('sel-motion'), o = [...sm.options].find(x => x.dataset.key === motionKey && +x.value === state.motion);
    if (o) o.selected = true; else { sm.value = state.motion; motionKey = (sm.selectedOptions[0] && sm.selectedOptions[0].dataset.key) || null; } }
  const mi = index.motions.find(x => x.id === state.motion);
  $('motionFrame').max = Math.max(motionFrames(), 1);
  $('motionFrame').disabled = $('motionPlay').disabled = motionFrames() === 0;
  const end = Math.round(animEnd() * fps());
  $('animFrame').max = Math.max(end, 1);
  $('animPlay').disabled = end === 0;
  document.title = (r ? r.name + ' - ' : '') + 'Custom Robo V2 Viewer';
  writeHash();
}

function writeHash() {
  history.replaceState(null, '', '#' + `r=${state.robo}&` + (state.face >= 0 ? `face=${state.face + 1}&` : '') + SLOTS.map(s => `${s}=${state[s]}`).join('&') +
    `&m=${state.motion}`);
}

function readHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  const out = { ...DEFAULT };
  const num = (k, d) => (q.has(k) && Number.isFinite(+q.get(k)) ? +q.get(k) : d);
  out.robo = num('r', DEFAULT.robo);
  // face=1..4 is a fixed face. Links from before the automatic face always carried f=0..3; its 0 was only the default
  out.face = num('face', num('f', 0) > 0 ? num('f', 0) + 1 : 0) - 1;
  for (const s of SLOTS) out[s] = num(s, DEFAULT[s]);
  out.motion = num('m', DEFAULT.motion);
  return out;
}

function clean(next) {
  const has = (kind, id) => index[kind].some(p => p.id === id);
  const out = { ...state, ...next };
  if (!has('robo', out.robo)) out.robo = DEFAULT.robo;
  // a part that is not listed (a hidden one from an old link) falls back to the slot's default; -1 stays empty
  for (const s of SLOTS) if (!has(s, out[s])) out[s] = out[s] >= 0 && has(s, DEFAULT[s]) ? DEFAULT[s] : -1;
  if (!index.motions.some(m => m.id === out.motion)) out.motion = -1;
  return out;
}

/** Apply a whole loadout, or the keys given; only the model files that changed are swapped. */
async function apply(next, { reframe = false } = {}) {
  const want = clean(next);
  // Jameson is several times the size of any other robo: the camera is set again on the way to it and away from it
  { const giant = id => { const r = index.robo.find(x => x.id === id); return !!r && r.name === 'Jameson'; };
    if (want.robo !== state.robo && (giant(want.robo) || giant(state.robo))) reframe = true; }
  if (want.robo !== state.robo && next.motion === undefined) {
    // keep the action across robos: a kid's run becomes the next robo's own run, a win pose its own win pose
    const from = index.robo.find(r => r.id === state.robo), to = index.robo.find(r => r.id === want.robo);
    const key = from && Object.keys(from.motions).find(k => from.motions[k] === state.motion);
    if (key && to) { want.motion = to.motions[key]; next = { ...next, motion: want.motion }; }
  }
  setLoading(true);
  try {
    const jobs = [];
    for (const k of KINDS) {
      if (want[k] !== state[k] || equipped[k] === undefined) {
        if (k === 'robo' && want.robo !== state.robo && next.face === undefined) want.face = DEFAULT.face;
        state[k] = want[k];
        jobs.push(equip(k, want[k]));
      }
    }
    state.face = want.face;
    await Promise.all(jobs);
    if (motion.data === undefined || (next.motion !== undefined && want.motion !== state.motion)) await setMotion(want.motion);
    setFace(state.face);
    syncUi();
    if (reframe) frame();
  } catch (err) {
    $('status').textContent = 'Could not load a model: ' + err.message;
    console.error(err);
  } finally {
    setLoading(false);
  }
}

function themeIndex() {
  const k = +(localStorage.getItem('cr64-theme') || 0);
  return k >= 0 && k < THEMES.length ? k : 0;
}

function setTheme(k) {
  const t = THEMES[k];
  document.documentElement.style.setProperty('--theme', t.css);
  $('themeIcon').src = t.icon;
  $('themeIcon').alt = t.name;
  $('themeBtn').title = `Player colour: ${t.name} (click for the next)`;
  try { localStorage.setItem('cr64-theme', String(k)); } catch (e) { /* private mode: not remembered */ }
}
setTheme(themeIndex());

function wire() {
  document.querySelectorAll('.panel-head').forEach(h => h.onclick = () => {
    const p = h.parentElement, open = p.dataset.open !== 'true';
    document.querySelectorAll('.panel').forEach(x => { x.dataset.open = 'false'; });   // one panel open at a time
    p.dataset.open = String(open);
  });
  // the mouse wheel over a drop-down steps through its options
  document.addEventListener('wheel', e => {
    const sel = e.target.closest && e.target.closest('select');
    if (!sel || sel.disabled) return;
    e.preventDefault();
    const opts = [...sel.options].filter(o => !o.disabled);
    const i = opts.indexOf(sel.selectedOptions[0]) + (e.deltaY > 0 ? 1 : -1);
    if (i < 0 || i >= opts.length) return;
    sel.value = opts[i].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, { passive: false });
  $('sel-robo').onchange = e => apply({ robo: +e.target.value });
  $('sel-type').onchange = e => apply({ robo: (+e.target.value === OTHERS ? index.robo.find(r => r.name === OTHERS_ORDER[0]) : index.robo.find(r => pageOf(r) === +e.target.value)).id });
  for (const s of SLOTS) $('sel-' + s).onchange = e => apply({ [s]: +e.target.value });
  $('faceSel').onchange = e => { setFace(+e.target.value); writeHash(); };
  // the colour lists: the body's main colour and accent, and one for each part
  const COLS = Object.keys(TINTS).filter(k => k).map(k => `<option value="${k}">${k[0].toUpperCase() + k.slice(1)}</option>`).join('');
  $('tintSelB').innerHTML = '<option value="">As main</option><option value="robo">By robo</option><option value="orig">Original</option>' + COLS;
  for (const s of ['gun', 'bomb', 'pod', 'legs']) $('tint-' + s).innerHTML = '<option value="body">As body</option><option value="">Original</option>' + COLS;
  const setTint = () => {
    const on = $('optPort').checked, set = (u, name) => { const h = on ? TINTS[name] : null; u.value.set(h == null ? 0 : h / 360, 0.7, h == null ? 0 : 1); return h; };      // 0.7: the port's strength
    const h = set(tint, $('tintSel').value), b = on ? $('tintSelB').value : '';
    const cur = index.robo.find(x => x.id === state.robo), e = cur && tintInfo[cur.file];
    { const sc = cur && schemes[cur.name]; if (cur && darks[cur.file]) darks[cur.file].value = (sc && sc.dark && sc.dark[$('tintSel').value]) ?? (sc && sc.bright) ?? (e && e.dark) ?? 1; const from = sc && sc.shift && typeof sc.shift === 'object' ? (sc.shift[$('tintSel').value] ?? sc.shift.default ?? (e && e.main)) : e && e.main;
      if (sc && sc.shift && h != null && from != null) shiftU.value.set(((h - from + 720) % 360) / 360, 1); else shiftU.value.set(0, 0); }
    if (b === 'robo') {
      const sc = cur && schemes[cur.name], pick = sc && sc.accent != null ? (typeof sc.accent === 'object' ? (sc.accent[$('tintSel').value] ?? sc.accent.default) : sc.accent) : null;
      if (h == null || !e || e.two) tintB.value.set(0, 0, 0);      // nothing to go by (or Bayonet, which has its own pairs)
      else if (pick != null) {                                      // the hand-made entry
        if (pick === 'main') tintB.value.set(0, 0, 0); else if (pick === 'original') tintB.value.set(0, 0, 2);
        else tintB.value.set((typeof pick === 'number' ? pick : TINTS[pick] ?? h) % 360 / 360, 0.7, 1);
      }
      else if (e.acc == null || (e.share ?? 1) < MONO_SHARE) tintB.value.set(0, 0, 0);      // first draft: a robo with little trim is one colour
      else { const off = (e.acc - e.main + 540) % 360 - 180; tintB.value.set(((h + Math.sign(off) * (Math.abs(off) < ACC_SPLIT ? ACC_NEAR : ACC_FAR) + 360) % 360) / 360, 0.7, 1); }
    } else if (b === 'orig') tintB.value.set(0, 0, 2); else set(tintB, b);
    for (const s of ['gun', 'bomb', 'pod', 'legs']) {
      const v = $('tint-' + s).value;
      if (!on || !$('tintParts').checked) { tints[s].value.set(0, 0, 0); tintsB[s].value.set(0, 0, 0); }
      else if (v === 'body') { tints[s].value.copy(tint.value); tintsB[s].value.copy(tintB.value); }
      else { set(tints[s], v); tintsB[s].value.set(0, 0, 0); }
    }
    // a two-colour robo's own pairs (deep Blue, the changed-over ones) only while its second colour is left to follow the first
    const auto = !b || b === 'robo';
    deepCol.value = twoCol.value ? (h === TINTS.blue ? 1 : !auto ? 0 : h === TINTS.orange ? 2 : h === TINTS.purple ? 3 : 0) : 0; flipCol.value = twoCol.value && auto && h === TINTS.yellow ? 1 : 0; };
  window.crSetTint = setTint;
  // "keepRect": [left, top, right, bottom] (0 to 1): a patch of the robo's picture left alone (Stella's cheek make-up)
  // "face": ["g2:tex"]: that picture is recoloured even where it is marked as a face (Stinger Head's red crest)
  // "tex" (or "g2:tex") names the pictured surfaces, which "keep" can leave alone (a face's make-up)
  // a slot is named "col0" (everywhere on the robo) or "g2:col0" (only on that piece of the model)
  window.crSchemes = () => { for (const s of swapped) { const sc = schemes[s.name], has = k => sc && sc[k] && (sc[k].includes(s.slot) || sc[k].includes(s.grp + ':' + s.slot)); if (s.tex) { s.tex.value = has('keep') ? 1 : 0; s.noMask.value = has('face') ? 1 : 0; s.rect.value.fromArray(sc && sc.keepRect || [0, 0, 0, 0]); s.faceR.value.fromArray(sc && sc.faceRect || [0, 0, 0, 0]); s.faceH.value.fromArray((sc && sc.faceHue || [0, 360]).map(h => h / 360)); s.shiftT.value.set(((sc && sc.shiftFrom) ?? (tintInfo[s.file] && tintInfo[s.file].main) ?? 0) / 360, has('light') ? 2 : has('shiftSlots') ? 1 : 0); continue; } s.acc.value = has('swap') ? 1 - s.base : s.base; s.mode.value = has('keep') ? 1 : has('white') ? 3 : has('match') ? 5 : has('vivid') ? 10 : has('pale') ? 9 : has('light') ? 7 : has('darker') ? 8 : has('shiftSlots') ? 6 : s.mode0; s.from.value = ((sc && sc.shiftFrom) ?? (tintInfo[s.file] && tintInfo[s.file].main) ?? 0) / 360; } };
  // test aid: the colour slots of the robos loaded so far (name, slot, its colour, whether it counts as accent or is kept)
  window.crSlots = () => swapped.filter(s => !s.tex).map(s => `${s.name} | ${s.grp}:${s.slot} | rgb(${s.env.join(',')}) | ${s.mode.value === 10 ? 'vivid' : s.mode.value === 9 ? 'pale' : s.mode.value === 8 ? 'darker' : s.mode.value === 7 ? 'light' : s.mode.value === 6 ? 'shift' : s.mode.value === 5 ? 'match' : s.mode.value === 3 ? 'white' : s.mode.value === 1 ? 'kept' : s.acc.value ? 'accent' : 'main'}`);
  $('tintSel').onchange = setTint; $('tintSelB').onchange = setTint; $('tintParts').onchange = () => { setTint(); setPort(); };
  for (const s of ['gun', 'bomb', 'pod', 'legs']) $('tint-' + s).onchange = setTint;
  // "Port features" (View): the port's extras are hidden, and off, unless it is ticked. Remembered between visits.
  const setPort = () => { $('portFeatures').hidden = !$('optPort').checked; setTint();
    for (const e of document.querySelectorAll('.port-only')) e.hidden = !$('optPort').checked || !$('tintParts').checked;
    $('tintParts').disabled = !$('optPort').checked; $('tintPartsRow').classList.toggle('off', !$('optPort').checked);      // a port feature: of no use without them
    try { localStorage.setItem('crv2-port', $('optPort').checked ? '1' : '0'); } catch (e) { /* private mode: not remembered */ } };
  try { $('optPort').checked = localStorage.getItem('crv2-port') === '1'; } catch (e) { /* off */ }
  $('optPort').onchange = setPort; setPort();
  $('sel-motion').onchange = e => { motionKey = (e.target.selectedOptions[0] && e.target.selectedOptions[0].dataset.key) || null; apply({ motion: +e.target.value }); };
  $('motionAll').onchange = () => syncUi();
  $('motionPlay').onclick = () => {
    motion.playing = !motion.playing;
    if (motion.playing && motion.f >= motionFrames()) motion.f = 0;
    $('motionPlay').textContent = motion.playing ? 'Pause' : 'Play';
  };
  $('motionFrame').oninput = e => {
    motion.playing = false;
    $('motionPlay').textContent = 'Play';
    motion.f = +e.target.value;
    posed();
  };
  const cycle = d => { descSlot = SLOTS[(SLOTS.indexOf(descSlot) + d + SLOTS.length) % SLOTS.length]; syncUi(); };
  $('descPrev').onclick = () => cycle(-1);
  $('descNext').onclick = () => cycle(1);
  $('descJp').onchange = () => syncUi();
  for (const k of SLOTS) $('sel-' + k).addEventListener('change', () => { descSlot = k; statSlot = k; });
  for (const k of ['sel-type', 'sel-robo']) $(k).addEventListener('change', () => { statSlot = 'robo'; });
  const statCycle = d => { statSlot = STAT_SLOTS[(STAT_SLOTS.indexOf(statSlot) + d + STAT_SLOTS.length) % STAT_SLOTS.length]; syncUi(); };
  $('statPrev').onclick = () => statCycle(-1);
  $('statNext').onclick = () => statCycle(1);
  $('randBtn').onclick = () => {
    const pick = all => { const a = all.filter(shown); return a[Math.floor(Math.random() * a.length)].id; };
    apply({ gun: pick(index.gun), bomb: pick(index.bomb), pod: pick(index.pod), legs: pick(index.legs) });
  };
  $('clearBtn').onclick = () => apply({ gun: -1, bomb: -1, pod: -1, legs: -1 });
  $('resetBtn').onclick = () => apply({ ...DEFAULT }, { reframe: true });
  $('animPlay').onclick = () => {
    anim.playing = !anim.playing;
    if (anim.playing && anim.t >= animEnd() - 1e-6) setFrame(0);
    $('animPlay').textContent = anim.playing ? 'Pause' : 'Play';
  };
  $('animFrame').oninput = e => { anim.playing = false; $('animPlay').textContent = 'Play'; setFrame(+e.target.value); };
  $('optGrid').onchange = e => { grid.visible = e.target.checked; };
  try { $('optTarget').checked = localStorage.getItem('crv2-target') !== '0'; } catch (e) { /* on */ }
  battle.targetOn = $('optTarget').checked;
  $('optTarget').onchange = e => { battle.setTarget(e.target.checked);
    try { localStorage.setItem('crv2-target', e.target.checked ? '1' : '0'); } catch (err) { /* private mode: not remembered */ } };
  $('optWire').onchange = e => { view.wire = e.target.checked; applyView(); };
  $('optSpin').onchange = e => { if (!e.target.checked) rig.rotation.y = 0; };
  // actions: the buttons and their keys (Space, F, B, G), as in the Battle Revolution viewer
  let aimed = false;
  const shoot = fn => { if (fn() && !aimed) { aimed = true; targetCam(); } };
  const jump = $('jumpBtn');
  jump.onpointerdown = () => { prepareActions(); battle.press(); };
  jump.onpointerup = jump.onpointerleave = () => battle.release();
  $('fireBtn').onclick = () => shoot(() => battle.fire());
  $('bombBtn').onclick = () => shoot(() => battle.bomb());
  $('podBtn').onclick = () => shoot(() => battle.pod());
  $('chargeBtn').onclick = () => shoot(() => battle.charge());
  $('homeBtn').onclick = () => { battle.reset(); aimed = false; frame(); };   // clears the shots; the robo stays where it is
  $('targetCamBtn').onclick = targetCam;
  const typing = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
  addEventListener('keydown', e => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey || $('about').open) return;
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { prepareActions(); battle.press(); } }
    else if (e.repeat) return;
    else if (e.code === 'KeyF') $('fireBtn').click();
    else if (e.code === 'KeyB') $('bombBtn').click();
    else if (e.code === 'KeyG') $('podBtn').click();
    else if (e.code === 'KeyC') $('chargeBtn').click();
  });
  addEventListener('keyup', e => { if (e.code === 'Space') battle.release(); });
  $('recenterBtn').onclick = () => frame(null);
  $('frontBtn').onclick = () => frame([0, 0.15, 1]);
  $('sideBtn').onclick = () => frame([1, 0.15, 0]);
  $('backBtn').onclick = () => frame([0, 0.15, -1]);
  $('themeBtn').onclick = () => setTheme((themeIndex() + 1) % THEMES.length);
  $('aboutBtn').onclick = () => $('about').showModal();
  $('shotBtn').onclick = () => {
    renderer.render(scene, camera);
    const a = document.createElement('a');
    a.download = `${index.robo.find(r => r.id === state.robo).name.replace(/\W+/g, '_')}_v2.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
  };
  $('saveBtn').onclick = () => {
    const names = Object.fromEntries(SLOTS.map(s => [s, index[s].find(p => p.id === state[s])?.name || null]));
    const doc = { app: 'custom-robo-v2-viewer', version: 2, ...state,
      robo_name: index.robo.find(r => r.id === state.robo).name, part_names: names };
    const a = document.createElement('a');
    a.download = 'loadout_v2.json';
    a.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 1)], { type: 'application/json' }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('openBtn').onclick = () => $('openFile').click();
  $('openFile').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const doc = JSON.parse(await f.text());
      if (doc.app !== 'custom-robo-v2-viewer') throw new Error('not a Custom Robo V2 Viewer loadout');
      const next = {};
      for (const k of ['robo', 'face', 'motion', ...SLOTS]) if (Number.isFinite(doc[k])) next[k] = doc[k];
      if (!(doc.version >= 2) && next.face === 0) next.face = DEFAULT.face;    // version 1 saved 0 for "not chosen"
      $('status').textContent = '';
      await apply(next, { reframe: true });
    } catch (err) {
      $('status').textContent = 'Could not open that file: ' + err.message;
    }
  };
  window.addEventListener('hashchange', () => apply(readHash()));
}

async function boot() {
  try {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('data/index.json: ' + res.status);
    index = await res.json();
    dekuRobo = index.robo.find(r => r.jp === 'デク') || null;      // the target in the action tests
    index.robo = index.robo.filter(r => r.jp !== 'デク');   // Deku: no description, not a body the game offers; hidden for now
    // the three trial pods (#T: weaker copies of Standard, Speed and Feint under the same names) are hidden too
    index.pod = index.pod.filter(p => !(p.tags || []).includes('trial'));
    if (index.pod.length) DEFAULT.pod = index.pod[0].id;
  } catch (err) {
    $('loading').textContent = 'No data found. Build it with tools\\n64v2\\convert_v2.py, then scripts\\build_viewer.py.';
    console.error(err);
    return;
  }
  loadShine();
  fillSelects();
  wire();
  for (const k of KINDS) state[k] = undefined;      // nothing is on the rig yet: apply() loads every kind
  await apply(readHash());
  loadTarget().catch(err => console.error(err));
  loadFx('bfx', 1);      // the hit burst
  booted = true;
  document.body.classList.remove('booting');
  setLoading(false);
  setLoading(false);
  frame();
}

loop();
boot();
