// Jumping, air moves and firing, at the game's 30 ticks a second, from the numbers in the robo and weapon records
// (the extract folder's notes\n64-model.md and, for V2's record layouts, notes\n64v2.md).
//
// From the game code: the jump (held for up to Jump time ticks toward Jump power units of height), gravity, the air
// dash and air jump with their start-up, count, speed, angle and recovery, and for guns the burst (rounds, bullets
// per round, interval), the spread angles, the three flight stages (frames, speed, turn rates toward the target),
// the hit size and the bullet's two colours.
// Bullets, bombs, pods and blasts are drawn with the game's own models (index.json fire.shot / fire.blast, data/fx
// and the podshot GLBs; notes\n64v2.md "What the weapons launch"): the gun's bullet, the bomb's missile, the creature
// a pod turns into, and the explosion type the record names. Their sizes, the blast's playback speed and the floor offset of a launched
// pod are worked out from the numbers, not read from the code.
// Read from the game's code (notes: n64v2.md, "Hits"):
// - The hit burst (0x801BAE5C / 0x801BB020): the "hit effect" model, played through in 15 ticks at the attacker's spot (a charge)
//   or the bullet's (a gun), upright and turned along the hit; meshes flagged 2 face the camera. Bombs and pods do not make one.
// - An effect mesh's colour (0x8004458C): its texture mixed toward tracks 16-18 by track 15, opacity 1 - track 14.
// - The target's reaction (0x801AD310, states 7, 8 and 10 of the robo update): every hit carries a down value and seven numbers.
//   The down value adds to a meter that falls 1 a tick; under the robo's limit it staggers, at the limit (or -1, a charge) it
//   is knocked down for the robo's down ticks, then gets up for 30 ticks ("power up") and cannot be hit for 60 more.
// - The charge (0x801ABD7C): three phases, each with its ticks, speed and elevation; flag bits 0-2 mean no hit can land on the
//   robo in that phase (the red look is drawn for those; the look itself and the smoke are copied by eye from the game running).
// The target is the game's Deku in a wireframe; it stands still and turns to the robo. Viewer's own: once it has got up it sinks
// into the floor and rises again in front of the robo, as the Battle Revolution viewer's Oil Can does.
// Stand-ins, because that part of the game is not decoded: a bullet's trail, the smoke puff's picture, and one world unit taken as ten model units.
import * as THREE from 'three';

const TICK = 1 / 30;
// Using a weapon locks the robo (V2's robo update 0x801A9F30, states 1 to 3, and the battle constants at ROM 0x41F790):
// no jump, air dash or other weapon until it is over. In the air it also stops the robo and lets it sink at SINK units
// a tick instead of falling, so most guns, whose lock lasts through their recovery, bring it to the floor.
const SINK = 4, BOMB_LOCK = 4, POD_LOCK = 10;
const UP = new THREE.Vector3(0, 1, 0);
const TARGET_DISTANCE = 600, TARGET_RADIUS = 40, TARGET_HEIGHT = 45;   // world units
const track = (x, t) => {
  if (!Array.isArray(x)) return x;
  if (t <= x[0][0]) return x[0][1];
  for (let i = 1; i < x.length; i++) if (t <= x[i][0]) {
    const [f0, v0] = x[i - 1], [f1, v1] = x[i];
    return v0 + (v1 - v0) * (t - f0) / (f1 - f0);
  }
  return x[x.length - 1][1];
};
/** The meshes of an effect model (a jet flame, a shot or a blast): vertex colours, a texture of one or more frames
 *  and 20 keyframe tracks each. `blend` draws every mesh see-through (the flames); otherwise a mesh whose texture
 *  and colours have no partial alpha is drawn solid, cut out where the texture is empty. */
function effect(fx, blend = false) {
  const group = new THREE.Group();
  group.userData.jet = true;      // kept out of the camera framing
  const meshes = fx.meshes.map(m => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(m.col.map(c => c / 255), 4));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(m.uv, 2));
    g.setIndex(m.tris);
    const k = m.tracks, moves = i => Array.isArray(k[i]) || k[i] !== 0;
    const scroll = !blend && (moves(12) || moves(13)), maps = [];
    let solid = !blend && !moves(14);
    for (let i = 3; i < m.col.length && solid; i += 4) if (m.col[i] !== 255) solid = false;
    if (m.tex) {
      const bytes = Uint8Array.from(atob(m.tex), c => c.charCodeAt(0)), n = m.w * m.h * 4;
      for (let i = 3; i < bytes.length && solid; i += 4) if (bytes[i] !== 0 && bytes[i] !== 255) solid = false;
      for (let f = 0; f < (m.frames || 1) && (f + 1) * n <= bytes.length; f++) {
        const map = new THREE.DataTexture(bytes.slice(f * n, (f + 1) * n), m.w, m.h, THREE.RGBAFormat);
        map.wrapS = map.wrapT = scroll ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        map.magFilter = THREE.LinearFilter; map.colorSpace = THREE.SRGBColorSpace; map.needsUpdate = true;
        maps.push(map);
      }
    }
    const mat = new THREE.MeshBasicMaterial({ map: maps[0] || null, vertexColors: true, transparent: !solid,
      depthWrite: solid, alphaTest: solid ? 0.5 : 0, side: THREE.DoubleSide, fog: false });
    // the game's second combiner cycle: colour = mix(texture x vertex colour, tracks 16-18, track 15)
    const prim = { value: new THREE.Vector4(0, 0, 0, 0) };
    mat.onBeforeCompile = sh => {
      sh.uniforms.prim = prim;
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 prim;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, prim.rgb, prim.a);');
    };
    const mesh = new THREE.Mesh(g, mat);
    mesh.userData.prim = prim;
    mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
    Object.assign(mesh.userData, { tracks: k, maps, scroll, last: m.last, size: [m.w, m.h], flags: m.flags });
    group.add(mesh);
    return mesh;
  });
  return { group, meshes };
}
function discard(e) {
  for (const m of e.meshes) { m.geometry.dispose(); m.material.dispose(); for (const t of m.userData.maps) t.dispose(); }
}
/** One flame at a BOOST point: local +Y runs along the point's direction, as the game builds it. */
function flame(node, jet) {
  const e = effect(jet, true), group = e.group;
  const d = new THREE.Vector3().fromArray(node.userData.dir || [0, -1, 0]).normalize();
  const z = new THREE.Vector3(1, 0, 0).cross(d);
  if (z.lengthSq() < 1e-6) z.set(0, 0, 1);
  z.normalize();
  group.matrix.makeBasis(d.clone().cross(z), d, z);
  group.matrixAutoUpdate = false;
  node.add(group);
  return e;
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Matrix4();
/** Tracks 0-2 scale the three axes, 3-5 and 6-8 are two of them (the third their cross product), 9-11 the offset
 *  (x 0.2), 12-13 the texture scroll (taken as texels), 14 the fade, 19 the texture frame (from 1). */
function pose(mesh, t) {
  const u = mesh.userData, k = u.tracks, v = i => track(k[i], t);
  _a.set(v(3), v(4), v(5)); _b.set(v(6), v(7), v(8)); _c.crossVectors(_a, _b);
  mesh.matrix.makeBasis(_c.multiplyScalar(v(0)), _a.multiplyScalar(v(1)), _b.multiplyScalar(v(2)));
  mesh.matrix.setPosition(v(9) * 0.2, v(10) * 0.2, v(11) * 0.2);
  mesh.material.opacity = Math.min(1, Math.max(0, 1 - v(14)));
  _col.setRGB(clamp01(v(16)), clamp01(v(17)), clamp01(v(18)), THREE.SRGBColorSpace);
  u.prim.value.set(_col.r, _col.g, _col.b, clamp01(v(15)));
  if (u.maps && u.maps.length > 1) mesh.material.map = u.maps[THREE.MathUtils.clamp(Math.round(v(19)) - 1, 0, u.maps.length - 1)];
  if (u.scroll && mesh.material.map) mesh.material.map.offset.set(v(12) * 10 / u.size[0], v(13) * 10 / u.size[1]);
}
/** Every mesh of an effect at tick n of its own loop. */
const loop = (e, n) => { for (const m of e.meshes) pose(m, m.userData.last ? n % (m.userData.last + 1) : 0); };
const _col = new THREE.Color(), clamp01 = x => Math.min(1, Math.max(0, x)), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const HIT_TICKS = 15;          // the hit burst's life (0x801BAE5C)
const POD_FLOOR = 60;
const DRIFT = 300;               // how far staggers may push the target before it returns (viewer's own)
const RISE = 12, DIP = 110;      // the target's move back to its spot (viewer's own)
/** A stand-in for the game's smoke puff (its picture was not found): a clump of soft white discs. */
function puffTexture() {
  if (puffTexture.map) return puffTexture.map;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  for (const [x, y, r] of [[32, 34, 20], [22, 28, 13], [42, 27, 14], [26, 42, 12], [41, 41, 13]]) {
    const d = g.createRadialGradient(x, y, 0, x, y, r);
    d.addColorStop(0, 'rgba(255,255,255,0.95)'); d.addColorStop(0.6, 'rgba(240,240,240,0.7)'); d.addColorStop(1, 'rgba(225,225,225,0)');
    g.fillStyle = d; g.beginPath(); g.arc(x, y, r, 0, 6.3); g.fill();
  }
  puffTexture.map = new THREE.CanvasTexture(c);
  puffTexture.map.colorSpace = THREE.SRGBColorSpace;
  return puffTexture.map;
}
const BLAST_RADIUS = 110;     // the blast models' own radius at their tracks' scale
const col = c => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

export class Battle {
  /** ctx: scene, rig, unit() scene units per world unit, numbers() the robo's numbers by name (legs applied),
   *  part(kind) the equipped item, point(kind, name) a named point's scene position or null,
   *  podNodes() the pod pieces, pose(key | null, frame), say(text), hide(on) the robo and its parts */
  constructor(ctx) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    ctx.scene.add(this.group);
    this.pos = new THREE.Vector3();          // world units from where the robo stood; y is height
    this.vel = new THREE.Vector3();
    this.state = 'ground';
    this.held = false; this.edge = false;
    this.acc = 0;
    this.shots = []; this.blasts = []; this.queue = [];
    this.firing = null;
    this.target = null;
    this.targetOn = true;      // the Practice target switch: off, nothing stands there and attacks go at the empty spot
    this.flash = 0;
    this.bursts = []; this.puffs = []; this.aura = 0; this.n = 0;
    this.react = { state: 0, T: 0, T0: 0, y: 0, sink: 0, vel: new THREE.Vector3(), air: false, front: false, meter: 0, immune: 0, hit: null, v: [0, 0, 0, 0, 0, 0, 0], face: new THREE.Vector3(0, 0, -1) };
    this.tpos = new THREE.Vector3(0, TARGET_HEIGHT, TARGET_DISTANCE);
  }

  get active() { return this.state !== 'ground' || this.shots.length || this.blasts.length || this.queue.length || !!this.firing || !!this.lock; }
  get airborne() { return this.state !== 'ground' && this.state !== 'land'; }
  /** A weapon can only be used from the free states: not while another one, a landing, an air jump's start-up, an air
   *  dash or a charge attack is going on. */
  get ready() { return !this.firing && !this.lock && (this.state === 'ground' || this.state === 'air'); }
  u() { return this.ctx.unit(); }
  scenePos(w) { return w.clone().multiplyScalar(this.u()); }
  roboPos() { return this.pos.clone(); }
  targetPos() { return this.tpos.clone(); }
  /** Show or hide the practice target. */
  setTarget(on) { this.targetOn = !!on; if (on) this.aim(); else this.showTarget(); }
  /** The target stands where it was put; it is only placed (the usual distance ahead of the robo) when it is not out yet. */
  aim() {
    if (!this.target || !this.target.visible || !this.home) this.retarget();
    this.showTarget();
  }
  /** On the floor with nothing in flight. */
  get settled() { return this.state === 'ground' && !this.firing && !this.lock && !this.shots.length && !this.blasts.length && !this.queue.length; }
  retarget() { this.tpos.set(this.pos.x, TARGET_HEIGHT, this.pos.z + TARGET_DISTANCE); this.home = this.tpos.clone(); this.react.fell = false; }

  showTarget() {
    if (!this.targetOn) { if (this.target) this.target.visible = false; return; }
    const model = this.ctx.target ? this.ctx.target() : null;      // the game's Deku, once its files have loaded
    if (model && this.target !== model) {
      if (this.target) this.group.remove(this.target);
      this.target = model; this.dummy = true;
      this.group.add(model);
    }
    if (this.dummy) {
      this.target.visible = true;
      this.target.position.copy(this.scenePos(this.targetPos().setY(this.react.y - this.react.sink * DIP)));
      this.target.rotation.y = Math.atan2(this.react.face.x, this.react.face.z);
      return;
    }
    if (!this.target) {
      const g = new THREE.CapsuleGeometry(TARGET_RADIUS, TARGET_HEIGHT * 2 - TARGET_RADIUS * 2 + 20, 4, 12);
      this.target = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x19e0d2, wireframe: true, transparent: true, opacity: 0.55 }));
      this.group.add(this.target);
    }
    this.target.visible = true;
    this.target.scale.setScalar(this.u());
    this.target.position.copy(this.scenePos(this.targetPos()));
  }

  reset() {
    this.vel.set(0, 0, 0); this.pos.y = 0;
    this.show();
    this.state = 'ground'; this.firing = null; this.lock = null; this.fall = 0; this.queue = [];
    for (const s of this.shots) this.drop(s);
    for (const b of this.blasts) this.clear(b);
    for (const b of this.bursts) this.clear(b);
    for (const p of this.puffs) { this.group.remove(p.mesh); p.mesh.material.dispose(); }
    this.shots = []; this.blasts = []; this.bursts = []; this.puffs = []; this.aura = 0;
    Object.assign(this.react, { state: 0, T: 0, y: 0, sink: 0, air: false, meter: 0, immune: 0, hit: null }); this.react.vel.set(0, 0, 0); this.shove = null;
    if (this.ctx.glow) this.ctx.glow(0, false);
    if (this.target) this.target.visible = false;
    this.ctx.pose(null);
    this.ctx.say('');
    this.place();
  }

  place() { this.ctx.rig.position.copy(this.scenePos(this.pos)); }
  /** Bring the robo back after a stealth dash. */
  show() { if (this.hidden) { this.hidden = false; this.ctx.hide(false); this.ctx.say(''); } }

  press() { if (!this.held) this.edge = true; this.held = true; }
  release() { this.held = false; }

  update(dt) {
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= TICK) { this.tick(); this.acc -= TICK; }
  }

  tick() {
    this.move();
    if (this.state !== 'dash') this.show();
    this.burst();
    this.holding();
    for (const q of this.queue) q.wait--;
    for (const q of this.queue.filter(x => x.wait <= 0)) q.run();
    this.queue = this.queue.filter(x => x.wait > 0);
    this.shots = this.shots.filter(s => this.fly(s));
    this.blasts = this.blasts.filter(b => this.grow(b));
    // the target stays where it stands, wherever the robo goes, and keeps the little slides of a stagger; only a
    // knock-down, or staggers that have pushed it DRIFT away from its spot, send it back in front of the robo
    if (this.target && this.target.visible && this.settled && this.react.state === 0 && !this.react.immune &&
        this.home && (d => d > DRIFT || (this.react.fell && d > 0.5))(Math.hypot(this.tpos.x - this.home.x, this.tpos.z - this.home.z))) {
      if (this.dummy) { this.react.state = 'move'; this.react.T = 0; } else { this.retarget(); this.showTarget(); }
    }
    if (this.shove && this.shove.left-- > 0) { this.tpos.addScaledVector(this.shove.dir, this.shove.step); this.showTarget(); }
    this.reactTick();
    this.jets();
    if (this.target && this.flash > 0) { this.flash--; (this.dummy ? this.target.userData.mat : this.target.material).color.set(this.flash ? 0xffffff : 0x19e0d2); }
    this.effects();
    this.place();
  }

  // ---- movement --------------------------------------------------------------------------------------
  move() {
    const F = this.ctx.numbers();
    if (!F) return;
    const g = 0.006 * F['Gravity'];                          // 200 x 0.3 x 0.01 x 0.01 per gravity point
    const edge = this.edge; this.edge = false;
    const jumper = 'Air jumps' in F;
    if (this.firing || this.lock) { this.locked(); return; }
    if (this.state === 'ground') {
      if (!edge) return;
      this.H = F['Jump time'];
      this.count = jumper ? F['Air jumps'] : F['Air dashes'];
      this.state = 'air'; this.t = 0; this.extra = 0;
    } else if (this.state === 'air') {
      this.t++;
      if (this.H > 0) {
        if (this.held) { this.boost = 2; this.H--; const n = F['Jump time']; this.vel.y += 0.5 * (g * n + Math.sqrt(n * n * g * g + 8 * g * F['Jump power'])) / n; }
        else this.H = 0;
      }
      if (edge && this.count > 0) {
        this.count--;
        this.E = this.E0 = F['Air delay'];
        this.vel.set(0, 0, 0);
        this.state = jumper ? 'airjump' : 'dash';
        this.H = jumper ? 0 : F['Dash time'];
        this.extra = F['Air recovery'];
      } else {
        this.vel.y -= g;
        this.ctx.pose('jump', this.t);
      }
    } else if (this.state === 'airjump') {
      this.ctx.pose('double_jump', 10 * (this.E0 - this.E) / Math.max(1, this.E0));
      if (this.E-- <= 0) { this.vel.set(0, Math.sqrt(2 * g * F['Air jump height']), 0); this.state = 'air'; this.t = 0; this.boost = 8; }
    } else if (this.state === 'dash') {
      this.ctx.pose('air_dash', 8.9);
      if (this.E > 0) { this.E--; this.vel.set(0, 0, 0); }
      else if (this.H-- > 0) {
        // V2: the angle is degrees below level; a stealth dash (Strike Vanisher, Burning Beast) hides the robo
        // for as long as it moves
        const a = THREE.MathUtils.degToRad(F['Dash angle']), v = 0.1 * F['Dash speed'];
        this.vel.set(0, -Math.sin(a) * v, Math.cos(a) * v);
        this.boost = 2;
        if (F['Stealth dash'] && !this.hidden) { this.hidden = true; this.ctx.hide(true); this.ctx.say('Stealth dash: hidden, guns cannot hit it'); }
      } else { this.state = 'air'; this.t = 20; this.vel.set(0, 0, 0); this.show(); }
    } else if (this.state === 'charge') {
      this.chargeTick();
      if (this.state === 'charge') { this.pos.add(this.vel); if (this.pos.y < 0) this.pos.y = 0; }
      return;
    } else if (this.state === 'land') {
      this.ctx.pose(this.landKey, 18.9 * (this.E0 - this.E) / this.E0);
      if (this.E-- <= 0) { this.state = 'ground'; this.ctx.pose(null); }
      return;
    }
    this.pos.add(this.vel);
    if (this.airborne && this.pos.y <= 0 && this.vel.y < 0) this.touchdown(F);
  }

  /** A tick of the robo while a weapon holds it. On the floor the weapon keeps its hold, and the landing delay follows
   *  once it lets go (letGo). */
  locked() {
    if (!this.airborne) return;
    const f = this.firing;
    if (!f || f.begun) this.vel.y = -SINK;
    this.pos.add(this.vel);
    if (this.pos.y > 0) return;
    this.fall = this.vel.y;
    this.pos.y = 0; this.vel.set(0, 0, 0); this.state = 'ground';
  }
  /** The weapon lets go: back to falling, to standing, or to the landing delay it held back. */
  letGo() {
    this.firing = this.lock = null;
    if (this.airborne) return;
    if (this.fall) { this.vel.y = this.fall; this.fall = 0; this.touchdown(this.ctx.numbers()); }
    else this.ctx.pose(null);
  }

  touchdown(F) {
    // from the game (0x801AE2F0): the impact is the landing speed against that of a fall from 600 units
    const impact = THREE.MathUtils.clamp(-this.vel.y / Math.sqrt(2 * 600 * 0.006 * F['Gravity']), 0, 1);
    const lock = Math.trunc(F['Landing'] * impact + this.extra);
    this.pos.y = 0; this.vel.set(0, 0, 0);
    this.landKey = this.count > 0 ? 'land' : 'land_long';
    this.E = this.E0 = lock;
    this.state = lock > 0 ? 'land' : 'ground';
    if (!lock) this.ctx.pose(null);
  }

  /** Hold the robo for a bomb or a pod, then let go. `run` is called when the hold ends (the bomb leaves then). */
  hold(ticks, key, frames, stops, run) {
    if (stops) this.vel.set(0, 0, 0);
    this.H = 0;
    this.lock = { left: ticks, ticks, key, frames, run };
  }
  holding() {
    const l = this.lock;
    if (!l) return;
    this.ctx.pose(l.key, l.frames * (l.ticks - l.left) / l.ticks);
    if (l.left-- > 0) return;
    if (l.run) l.run();
    this.letGo();
  }

  // ---- charge attack ---------------------------------------------------------------------------------
  // From the game (robo update 0x801E2340, 0x801E2F74), three phases, each playing 20 frames of the body's own
  // attack motion: wind-up (its frames at the wind-up speed), attack (its frames at the attack speed and climb
  // angle, turning toward the target; a touch hits for a power that fades from the first to the second number over
  // the attack, always knocks down, and stops the robo for 3 frames), recovery (its frames at the recovery speed,
  // sinking). The jets fire during the attack. Stand-in: the touch distance (the game adds the two robos' radii).
  charge() {
    const c = this.ctx.charge();
    if (!c || !this.ready) return false;
    this.aim();
    // viewer choice: a charge is a close-range move, so a target it could not reach steps in to 80% of its reach
    const e = THREE.MathUtils.degToRad(c.elevation), run = c.frames * c.speed * Math.cos(e);
    // (a rising attack is met early, before it has climbed over the target)
    const near = Math.max(TARGET_RADIUS + 60, c.windup * c.windup_speed + Math.min(0.6 * run, e > 0.05 ? 30 / Math.tan(e) : run) + 60);
    if (this.tpos.z - this.pos.z > near) { this.tpos.set(this.pos.x, TARGET_HEIGHT, this.pos.z + near); this.showTarget(); }
    this.firing = null;
    this.state = 'charge'; this.c = c; this.phase = 0; this.T = this.T0 = c.ticks[0]; this.stop = 0; this.struckBy = false;
    this.ctx.say(`${c.name}: power ${c.power[0]}`);
    return true;
  }
  chargeTick() {
    const c = this.c, done = () => (this.T0 - this.T) / Math.max(1, this.T0);
    const to = this.targetPos().sub(this.pos).setY(0), ahead = to.clone().normalize();
    // 0x801ABD7C: the pose runs 20 frames a phase; the speed is the phase's, along the facing at the phase's elevation
    this.ctx.pose('attack', 20 * this.phase + 20 * done());
    if (this.phase === 1) this.boost = 2;
    if (this.stop > 0) { this.stop--; this.vel.set(0, 0, 0); }
    else {
      const e = THREE.MathUtils.degToRad(c.angles[this.phase]), v = c.speeds[this.phase];
      this.vel.set(ahead.x * Math.cos(e) * v, Math.sin(e) * v, ahead.z * Math.cos(e) * v);
    }
    const t = this.targetPos();
    // only the attack phase hits, once, and not at all with flag bit 3; the target is put 30 units ahead of the robo
    if (this.targetOn && this.phase === 1 && !(c.flags & 8) && !this.struckBy && !this.react.immune && this.react.state !== 10 &&
        Math.hypot(t.x - this.pos.x, t.y - (this.pos.y + 50), t.z - this.pos.z) < TARGET_RADIUS + 50) {
      this.struckBy = true; this.stop = 3; this.flash = 6;
      this.burstAt(this.pos, ahead);
      if (this.dummy) {
        this.tpos.copy(this.pos).addScaledVector(ahead, 30).setY(TARGET_HEIGHT); this.react.y = this.pos.y;
        this.hurt({ down: -1, v: [0, 0, 0, 0, c.launch[0], c.launch[1], 100], dir: ahead });
      }
      this.ctx.say(`Hit: attack ${c.power[0]}, knocks down`);
    }
    if (--this.T <= 0) {
      if (this.phase < 2) { this.phase++; this.T = this.T0 = c.ticks[this.phase]; return; }
      this.vel.set(0, 0, 0);
      if (this.pos.y > 0) { this.state = 'air'; this.t = 20; this.H = 0; this.count = this.count || 0; this.extra = this.extra || 0; }
      else { this.state = 'ground'; this.ctx.pose(null); }
    }
  }

  // ---- the target's reaction (0x801AD310 and states 7, 8, 10 of the robo update) -------------------------------
  /** A hit on the target: { down, v: the seven numbers, dir: the push }. It is taken on the target's next tick. */
  hurt(h) { if (this.dummy) this.react.hit = h; }
  reactTick() {
    const r = this.react, pose = this.ctx.targetPose, B = this.ctx.targetBody && this.ctx.targetBody();
    if (!this.dummy || !pose || !B || !this.target.visible) return;
    const side = () => (r.front ? 'hit_front' : 'hit_back');
    if (r.state === 'move') {                                 // viewer's own: down into the floor, across, and up again
      r.T++;
      r.sink = r.T <= RISE ? r.T / RISE : Math.max(0, 2 - r.T / RISE);
      if (r.T === RISE) this.retarget();
      if (r.T >= 2 * RISE) { r.sink = 0; r.state = 0; }
      pose('idle', this.n % 60);
      r.hit = null;
      this.showTarget();
      return;
    }
    // the state's own tick
    if (r.state === 7) {                                      // stagger
      if (--r.T <= 0) r.state = 0;
      else {
        if (r.air) pose(side(), 0); else pose('land', r.T0 > 0 ? 18.9 * (r.T0 - r.T) / r.T0 : 0);
        r.vel.y -= 0.006 * r.v[3];
      }
    } else if (r.state === 8) {                               // knocked down: flight, fall, lying and standing up
      if (--r.T <= 0) { r.state = 10; r.T = r.T0 = 30; r.vel.set(0, 0, 0); r.immune = 60; }
      else {
        if (r.air) { pose(side(), 0); r.T0 = r.T; }
        else { const t = r.T0 - r.T; pose(side(), t < 30 ? t : r.T < 30 ? 60 - r.T : 29); }
        r.vel.y -= 0.006 * r.v[6];
      }
    } else if (r.state === 10) {                              // getting up
      if (--r.T > 0) pose('power_up', 20 * (r.T0 - r.T) / r.T0); else r.state = 0;
      r.immune = 60;
    }
    if (r.state === 0) { pose('idle', this.n % 60); r.face = this.pos.clone().sub(this.tpos).setY(0).normalize(); }
    if (r.meter > 0) r.meter--;
    if (r.immune > 0) r.immune--;
    // a hit
    const h = r.hit; r.hit = null;
    if (h && !r.immune) {
      const d = h.dir.clone().setY(0);
      if (d.lengthSq() < 1e-8) d.set(0, 0, 1);
      d.normalize();
      r.v = h.v;
      const launch = (speed, elev) => {
        const e = THREE.MathUtils.degToRad(elev), k = speed * B.push / 1000;
        r.vel.set(d.x * Math.cos(e) * k, Math.sin(e) * k, d.z * Math.cos(e) * k);
        r.air = true;
      };
      let down = r.state === 8;
      if (!down) {
        if (h.down >= 0) { r.meter += h.down; if (r.meter >= B.endure) down = true; } else down = true;
        if (!down) { r.state = 7; r.T = r.T0 = Math.trunc(h.v[2] * B.stagger / 100); launch(h.v[0], h.v[1]); }
        else { r.state = 8; r.T = r.T0 = B.down; r.fell = true; }
      }
      if (down) {                                             // (a hit on a downed robo launches it again; its time runs on)
        r.front = r.face.dot(d) < 0;                          // facing the push: it falls on its back, still facing the attacker
        r.face = r.front ? d.clone().negate() : d.clone();
        launch(h.v[4], h.v[5]);
        r.meter = 0;
      }
    }
    // movement (0x801A99AC, 0x801A9CDC on a flat floor): in the air it just moves; on the floor it slides, losing a fifth
    // of its speed a tick, and stops under 2 units a tick
    if (r.air) {
      this.tpos.x += r.vel.x; this.tpos.z += r.vel.z; r.y += r.vel.y;
      if (r.y <= 0 && r.vel.y <= 0) { r.y = 0; r.vel.y = 0; r.air = false; }
    } else {
      r.vel.y = 0;
      if (Math.hypot(r.vel.x, r.vel.z) > 2) r.vel.multiplyScalar(0.8); else r.vel.set(0, 0, 0);
      this.tpos.x += r.vel.x; this.tpos.z += r.vel.z;
    }
    this.showTarget();
  }

  // ---- hit burst, charge look ---------------------------------------------------------------------------
  /** The game's hit effect at a point, upright and turned along the hit. False until its file has loaded. */
  burstAt(at, dir) {
    const fx = this.ctx.effect('bfx', 1);
    if (!fx) return false;
    const b = this.place3d(fx, 1);
    b.mesh.position.copy(this.scenePos(at));
    const d = (dir || UP).clone().normalize();
    _a.crossVectors(d, UP);
    if (_a.lengthSq() < 1e-8) _a.set(1, 0, 0);
    _a.normalize(); _b.crossVectors(_a, UP);
    b.mesh.quaternion.setFromRotationMatrix(_m.makeBasis(_a, UP, _b));
    b.T = HIT_TICKS;
    this.bursts.push(b);
    return true;
  }
  puff() {
    const mat = new THREE.SpriteMaterial({ map: puffTexture(), transparent: true, depthWrite: false, fog: false });
    const mesh = new THREE.Sprite(mat);
    mesh.userData.jet = true;
    mesh.position.copy(this.scenePos(this.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 16, 22 + Math.random() * 12, 0))));
    this.group.add(mesh);
    this.puffs.push({ mesh, f: 0, turn: Math.random() * 6.28 });
  }
  effects() {
    this.n++;
    const lit = this.state === 'charge' && !!(this.c.flags & (1 << this.phase));
    this.aura = lit ? 1 : Math.max(0, this.aura - 0.04);
    if (this.ctx.glow) this.ctx.glow(this.aura, lit);
    if (lit && this.n % 2 === 0) this.puff();
    const u = this.u();
    this.puffs = this.puffs.filter(p => {
      if (++p.f > 24) { this.group.remove(p.mesh); p.mesh.material.dispose(); return false; }
      p.mesh.scale.setScalar((26 + 2.4 * p.f) * u);
      p.mesh.position.y += 0.5 * u;
      p.mesh.material.rotation = p.turn;
      p.mesh.material.opacity = 0.9 * (1 - p.f / 24);
      return true;
    });
    this.bursts = this.bursts.filter(b => {
      if (--b.T <= 0) { this.clear(b); return false; }
      for (const m of b.fx.meshes) {
        pose(m, Math.trunc((m.userData.last + 1) * (HIT_TICKS - b.T) / HIT_TICKS));
        if ((m.userData.flags & 2) && this.ctx.camera) {      // turned to the camera, keeping its size
          m.matrix.decompose(_a, _q, _s);
          _q.copy(b.mesh.quaternion).invert().multiply(this.ctx.camera.quaternion);
          m.matrix.compose(_a, _q, _s);
        }
      }
      return true;
    });
  }

  // ---- jet flames ------------------------------------------------------------------------------------
  // Each set of legs has its own flame (index.jets): two or three small meshes with a 16 x 16 texture and 20
  // keyframe tracks over 30 frames, drawn at every BOOST point of the legs along the point's direction. From the
  // game (0x801EF720): the flame has a level that runs to 1 while the jets fire and back to 0; frames 0-10 play as
  // it rises, 10-19 loop while it holds, 20-30 play as it falls. Inferred: the level moves 0.1 a tick, and which
  // moves fire the jets (here the held jump, the air jump and the air dash).
  jets() {
    const nodes = this.ctx.jetNodes(), jet = this.ctx.jet();
    if (nodes[0] !== this.jetAt || jet !== this.jetOf) {
      for (const f of this.flames || []) f.group.removeFromParent();
      this.flames = jet ? nodes.map(n => flame(n, jet)) : [];
      this.jetAt = nodes[0]; this.jetOf = jet;
    }
    const on = this.boost > 0 ? 1 : 0;
    if (this.boost > 0) this.boost--;
    const was = this.level || 0;
    this.level = on > was ? Math.min(1, was + 0.1) : Math.max(0, was - 0.1);
    this.jetTick = (this.jetTick || 0) + 1;
    const L = this.level, t = L === on ? 10 + this.jetTick % 10 : on > L ? L * 10 : 30 - L * 10;
    for (const f of this.flames) {
      f.group.visible = L > 0.05;
      if (f.group.visible) for (const m of f.meshes) pose(m, t);
    }
  }

  // ---- gun -------------------------------------------------------------------------------------------
  fire() {
    const gun = this.ctx.part('gun');
    if (!gun || !gun.fire || !this.ready) return false;
    const block = this.airborne ? gun.fire.air : gun.fire.ground;
    if (!block.stages.length) return false;
    this.aim();
    const F = this.ctx.numbers();
    this.vel.set(0, 0, 0); this.H = 0;
    this.firing = { gun, block, round: 0, wait: block.windup - 1, rest: 0, air: this.airborne,
      recover: Math.trunc(block.recover * ((F && F.gun_recovery) || 100) / 100) };
    this.ctx.say(`${gun.name}: ${block.rounds} x ${block.per}, attack ${block.stages[0].attack}` + (this.airborne ? ' (air version)' : ''));
    return true;
  }

  burst() {
    const f = this.firing;
    if (!f) return;
    // From the game (gun state 0x801AB1A8, gun update 0x801B1444): the wind-up, the rounds (interval + 1 ticks apart), on
    // the ground the gun's own rest, then the recovery, which plays 20 frames of the recovery motion.
    const key = this.airborne ? 'gun_jump' : 'gun';
    if (f.round < f.block.rounds) {
      this.ctx.pose(key, 0);
      if (f.wait-- > 0) return;
      this.round(f); f.round++; f.begun = true; f.wait = f.block.interval;
      if (f.round === f.block.rounds) { f.rest = f.air ? 0 : f.gun.fire.rest; f.left = f.recover; }
    } else if (f.rest > 0) { f.rest--; this.ctx.pose(key, 0); }
    else if (f.left > 0) { this.ctx.pose(key + '_recover', 20 * (f.recover - f.left) / f.recover); f.left--; }
    else this.letGo();
  }

  round(f) {
    const b = f.block, k = 1 / this.u();
    const from = (this.ctx.point('gun', 'NSHOT') || this.ctx.rig.position.clone().add(new THREE.Vector3(0, 60 * this.u(), 0))).multiplyScalar(k);
    const aim = this.targetPos().sub(from).normalize();
    const side = new THREE.Vector3().crossVectors(UP, aim).normalize();
    for (let i = 0; i < b.per; i++) {
      // (i x step - start) degrees, about the up axis or the side axis, then the record's random scatter on both
      const a = THREE.MathUtils.degToRad(i * b.step - b.start);
      const dir = aim.clone();
      if (b.yaw) dir.applyAxisAngle(UP, -a); else dir.applyAxisAngle(side, -a);
      const sc = () => THREE.MathUtils.degToRad((Math.random() * 2 - 1) * b.scatter);
      dir.applyAxisAngle(side, sc()).applyAxisAngle(UP, sc());
      this.shots.push(this.bullet(f.gun, b, from.clone(), dir));
    }
  }

  /** The bullet the gun's record names. Its size follows the flight stage's hit radius (the models are 100 across
   *  at their tracks' scale, and the radius is what changes where the game's bullets grow or shrink: Flame 18 to
   *  45, Bubble 60 to 30, Giant 110); inferred, not read from the code. A plain ball until its file has loaded. */
  bullet(gun, block, pos, dir) {
    const fx = this.ctx.effect('shot', gun.fire.shot);
    let drawn;
    if (fx) drawn = this.place3d(fx, block.stages[0].size / 100);
    else {
      const r = block.stages[0].size * 0.16 * this.u();
      drawn = { mesh: new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8),
        new THREE.MeshBasicMaterial({ color: col(gun.fire.core), transparent: true, opacity: gun.fire.alpha / 255 })) };
      drawn.mesh.scale.set(r, r, r * 3);
      this.group.add(drawn.mesh);
    }
    drawn.mesh.visible = false;      // until its first move puts it in place
    // the record's two colours are taken as the trail's: only the guns whose stages have a trail length set them
    const trail = new THREE.Line(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: col(gun.fire.glow), transparent: true, opacity: 0.8 }));
    trail.frustumCulled = false;
    this.group.add(trail);
    return { kind: 'bullet', gun, block, pos, dir, stage: 0, f: 0, ...drawn, trail, path: [pos.clone()], age: 0 };
  }

  fly(s) {
    if (s.kind === 'bomb') return this.lob(s);
    if (s.kind === 'pod') return this.crawl(s);
    let st = s.block.stages[s.stage];
    if (s.f >= st.frames) {
      s.stage++; s.f = 0;
      st = s.block.stages[s.stage];
      if (!st) { this.drop(s); return false; }
    }
    s.f++;
    // homing: turn toward the target by at most the stage's rate, sideways and up-down separately
    const to = this.targetPos().sub(s.pos).normalize();
    if ((st.turn[0] || st.turn[1]) && (!s.gun.fire.front_only || to.dot(s.dir) > 0)) {
      const yaw = v => Math.atan2(v.x, v.z), pitch = v => Math.asin(THREE.MathUtils.clamp(v.y, -1, 1));
      let dy = yaw(to) - yaw(s.dir);
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const y = yaw(s.dir) + THREE.MathUtils.clamp(dy, -st.turn[0], st.turn[0]);
      const p = pitch(s.dir) + THREE.MathUtils.clamp(pitch(to) - pitch(s.dir), -st.turn[1], st.turn[1]);
      s.dir.set(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
    }
    s.pos.addScaledVector(s.dir, st.speed);
    s.path.push(s.pos.clone());
    while (s.path.length > (s.fx ? st.trail + 1 : Math.max(4, st.trail))) s.path.shift();
    s.mesh.visible = true;
    s.mesh.position.copy(this.scenePos(s.pos));
    if (s.fx) {
      // the model's +Y is its nose and +Z its top
      _a.crossVectors(s.dir, UP);
      if (_a.lengthSq() < 1e-6) _a.set(1, 0, 0);
      _a.normalize(); _b.crossVectors(_a, s.dir);
      s.mesh.quaternion.setFromRotationMatrix(_m.makeBasis(_a, s.dir, _b));
      s.mesh.scale.setScalar(st.size / 100 * this.u());
      loop(s.fx, ++s.age);
    } else s.mesh.lookAt(this.scenePos(s.pos.clone().add(s.dir)));
    s.trail.geometry.setFromPoints(s.path.map(p => this.scenePos(p)));
    const hit = this.targetOn && s.pos.distanceTo(this.targetPos()) < st.size + TARGET_RADIUS;
    if (hit) this.struck(st.attack, s.pos, st.size, st, s.dir);
    if (hit || s.pos.y < -5) { this.drop(s); return false; }
    return true;
  }

  drop(s) { this.clear(s); if (s.trail) this.group.remove(s.trail); }
  /** Take a shot's or blast's drawing out of the scene. */
  clear(x) {
    this.group.remove(x.mesh);
    if (x.fx) discard(x.fx);
    if (x.shot) x.shot.dispose();
  }
  /** An effect model in the scene: `k` world units per unit of the model at its tracks' scale. */
  place3d(fx, k) {
    const e = effect(fx), mesh = new THREE.Group();
    mesh.add(e.group);
    mesh.scale.setScalar(k * this.u());
    mesh.userData.jet = true;
    loop(e, 0);
    this.group.add(mesh);
    return { mesh, fx: e };
  }
  /** The explosion of a bomb or pod: the record's blast model, once or several times `interval` ticks apart along
   *  the way it was heading (Wave 3 or 4, Delay 2). */
  explode(pos, b, heading) {
    const one = at => this.blast({ pos: at, radius: b.radius, grow: b.grow, hold: b.hold, height: b.height, attack: b.attack, model: b.model, down: b.down, v: b.v });
    one(pos.clone());
    const step = heading ? heading.clone().setY(0) : new THREE.Vector3();
    for (let i = 1; i < (b.blasts || 1); i++) {
      const at = pos.clone().addScaledVector(step, i * b.interval);
      this.queue.push({ wait: i * b.interval, run: () => one(at) });
    }
  }

  struck(attack, at, size, st, dir) {
    if (st && st.v) this.hurt({ down: st.down, v: st.v, dir: dir || this.targetPos().sub(this.pos) });
    this.flash = 4;
    this.ctx.say(`Hit: attack ${attack}`);
    if (this.burstAt(at, dir || this.targetPos().sub(this.pos))) return;
    this.blast({ pos: at.clone(), radius: [size, size * 1.3], grow: 3, hold: 3, color: 0xffe9a0 });
  }

  // ---- bomb ------------------------------------------------------------------------------------------
  bomb() {
    const part = this.ctx.part('bomb');
    if (!part || !part.fire || !this.ready) return false;
    const air = this.airborne, b = air ? part.fire.air : part.fire.ground;
    if (!b.speed) return false;
    this.aim();
    this.hold(BOMB_LOCK, air ? 'bomb_jump' : 'bomb', 0, true, () => this.toss(part, b, air));
    return true;
  }
  toss(part, b, air) {
    const k = 1 / this.u();
    const from = (this.ctx.point('bomb', 'NSHOT') || this.ctx.point('bomb', 'SHOT') || this.ctx.rig.position.clone().add(new THREE.Vector3(0, 60 * this.u(), 0))).multiplyScalar(k);
    // From the game (launch 0x801EBB10, flight 0x801E9D34): each bomb aims at a point offset from the target (side,
    // forward) and takes distance / speed ticks along the straight line to it, bowed by sin(pi t) x distance x 0.003
    // x arch upward and x curve sideways; past the end it keeps its last heading at the same speed. Standard bombs
    // arch 100, Straight bombs 0. Inferred: the aim point is the target's middle.
    const aimAt = this.targetPos();
    const fwd = aimAt.clone().sub(from).setY(0).normalize(), sideways = fwd.clone().applyAxisAngle(UP, Math.PI / 2);
    for (const [side, forward, arch, curve] of b.paths || [[0, 0, 100, 0]]) {
      const to = aimAt.clone().addScaledVector(sideways, side).addScaledVector(fwd, forward);
      const D = to.clone().sub(from), dist = D.length();
      D.normalize();
      const c0 = UP.clone().cross(D).normalize(), up = D.clone().cross(c0);
      // the missile the record names, its size the block's percentage; a plain ball until its file has loaded
      const fx = this.ctx.effect('shot', part.fire.shot);
      let drawn;
      if (fx) drawn = this.place3d(fx, (b.size || 100) / 100);
      else { drawn = { mesh: new THREE.Mesh(new THREE.SphereGeometry(9 * this.u(), 10, 8), new THREE.MeshLambertMaterial({ color: 0x30343c })) }; this.group.add(drawn.mesh); }
      this.shots.push({ kind: 'bomb', b: { ...b, model: part.fire.blast }, from: from.clone(), pos: from.clone(), D, c0, up, dist, arch, curve, n: 0,
        total: Math.max(1, Math.trunc(dist / b.speed)), dir: D.clone(), ...drawn, age: 0, fuse: b.fuse });
    }
    this.ctx.say(`${part.name}: attack ${b.attack}, blast ${b.radius[0]} to ${b.radius[1]}` + (air ? ' (air version)' : ''));
    return true;
  }

  lob(s) {
    if (!s.landed) {
      const prev = s.pos.clone();
      if (s.n < s.total) {
        s.n++;
        const bow = Math.sin(Math.PI * s.n / s.total) * s.dist * 0.003;
        s.pos.copy(s.from).addScaledVector(s.D, s.n * s.dist / s.total).addScaledVector(s.up, s.arch * bow).addScaledVector(s.c0, s.curve * bow);
        s.dir.copy(s.pos).sub(prev).normalize();
      } else s.pos.addScaledVector(s.dir, s.b.speed);
      const t = this.targetPos();
      const touch = this.targetOn && Math.hypot(s.pos.x - t.x, s.pos.z - t.z) < TARGET_RADIUS + 9 && s.pos.y < TARGET_HEIGHT * 2 + 9;   // stand-in for the game's hit test
      if (s.pos.y <= 0) { s.pos.y = 0; s.landed = true; }
      if (touch || s.n > s.total + 90) { s.landed = true; s.fuse = 0; }
    }
    if (s.landed && s.fuse-- <= 0) {
      this.explode(s.pos.clone(), s.b, s.dir.clone().multiplyScalar(s.b.speed));
      this.drop(s);
      return false;
    }
    s.mesh.position.copy(this.scenePos(s.pos));
    // the missile's nose is its +Y; its flames loop a frame a tick
    if (s.fx) { s.mesh.quaternion.setFromUnitVectors(UP, s.dir); loop(s.fx, ++s.age); }
    return true;
  }

  // ---- pod -------------------------------------------------------------------------------------------
  pod() {
    const part = this.ctx.part('pod');
    if (!part || !part.fire || !this.ready) return false;
    this.aim();
    const nodes = this.ctx.podNodes();
    const p = part.fire, k = 1 / this.u(), air = this.airborne ? 1 : 0;
    // From the game (launch 0x801ED730, update 0x801EC65C). A press sends `per` pods while fewer than `count` are
    // out, fanned by `spread` degrees. Each flies `frames` ticks at the launch speed and elevation, then cruises:
    // it turns a share of the angle to the target every tick, rides a spring toward its hover height, and starts
    // tracking (other speed, turn rate and hover height, after a pause) while the target is inside its range and
    // cone. It blows up inside the fuse distance, when its life runs out, or outside the arena.
    const out = this.shots.filter(s => s.kind === 'pod').length;
    if (out >= p.count) { this.ctx.say(`${part.name}: ${p.count} already out`); return false; }
    const aim = this.targetPos().sub(this.pos).setY(0).normalize();
    for (let i = 0; i < p.per; i++) {
      const src = nodes[(out + i) % Math.max(1, nodes.length)];
      // what flies is the model the record names (a cockroach, a fish, a dolphin...), not the part on the robo's
      // back; the part's own piece stands in until that file has loaded
      const shot = this.ctx.podShot(p.shot);
      const mesh = shot ? shot.object : src ? src.clone(true) : new THREE.Mesh(new THREE.SphereGeometry(12 * this.u(), 8, 6), new THREE.MeshLambertMaterial({ color: 0x8a8f99 }));
      const at = new THREE.Vector3();
      if (src) src.getWorldPosition(at); else at.copy(this.ctx.rig.position).add(new THREE.Vector3(0, 70 * this.u(), 0));
      if (shot) mesh.scale.setScalar(this.u() / 10 / shot.modelScale * (p.size || 100) / 100);
      else if (src) { src.getWorldQuaternion(mesh.quaternion); src.getWorldScale(mesh.scale); mesh.matrixAutoUpdate = true; }
      this.group.add(mesh);
      const face = aim.clone();
      // V2: a launch heading per pod in degrees (180 for the Rear Shoot pods, +-40 for Double Wave); read by value, not traced
      if (p.yaw && p.yaw[air][i % 2]) face.applyAxisAngle(UP, THREE.MathUtils.degToRad(p.yaw[air][i % 2]));
      if (p.per >= 2) face.applyAxisAngle(UP, THREE.MathUtils.degToRad(Math.trunc((0.5 - 2 * i / p.per) * p.spread)));   // the game's own fan
      const vel = new THREE.Vector3(face.x, Math.tan(THREE.MathUtils.degToRad(p.elevation[air])), face.z).normalize().multiplyScalar(p.launch[air]);
      // a pod's height is counted from POD_FLOOR below the floor (it rests at 60 and hovers at 60 + its hover
      // height), so its model, whose feet are at its origin, is drawn that much lower
      this.shots.push({ kind: 'pod', p: { ...p, model: p.blast }, pos: at.multiplyScalar(k).setY(at.y + POD_FLOOR), vel, face, mesh, shot, age: 0, wait: p.frames[air], life: p.life,
        track: 0, pause: 0, yaw0: Math.atan2(face.x, face.z), q0: mesh.quaternion.clone() });
    }
    this.hold(POD_LOCK, air ? 'cannon_jump' : 'cannon', 10, false);
    this.ctx.say(`${part.name}: ${p.per} sent (${p.count} at most), attack ${p.attack}, blast ${p.radius[0]} to ${p.radius[1]}`);
    return true;
  }

  crawl(s) {
    const p = s.p, t = this.targetPos();
    let boom = false;
    if (s.wait > 0) { s.wait--; s.pos.add(s.vel); }
    else {
      const to = t.clone().sub(s.pos).setY(0), dist = to.length();
      const seen = dist < p.range && THREE.MathUtils.radToDeg(to.angleTo(s.face)) < p.cone;
      if (seen && !s.track) s.pause = p.pause;
      s.track = seen ? 1 : 0;
      const side = UP.clone().cross(s.face);
      s.face.applyAxisAngle(UP, Math.atan2(side.dot(to), s.face.dot(to)) * 0.001 * p.turn[s.track]).setY(0).normalize();
      if (s.pause > 0) { s.pause--; s.vel.set(0, 0, 0); }
      else { const v = p.speeds[s.track]; s.vel.x = s.face.x * v; s.vel.z = s.face.z * v; }
      s.vel.y -= 0.3;
      s.pos.add(s.vel);
      const d = t.clone().sub(s.pos);
      if (d.x * d.x + d.z * d.z < p.fuse[0] * p.fuse[0] && Math.abs(d.y + POD_FLOOR) < p.fuse[1]) boom = true;
      if (--s.life <= 0) boom = true;
    }
    // the floor: a pod rides 60 above it, and once launched springs toward its hover height
    if (s.pos.y < 70) s.pos.y = 60;
    if (s.wait <= 0) { s.vel.y += (p.hover[s.track] + 60 - s.pos.y) * 0.01; s.vel.y *= 0.9; }
    if (Math.abs(s.pos.x - this.pos.x) > 1500 || Math.abs(s.pos.z - this.pos.z) > 1500 || Math.abs(s.pos.y) > 2000) boom = true;   // the arena's edge, measured here from the robo
    const drawn = s.pos.clone().setY(s.pos.y - POD_FLOOR);
    s.mesh.position.copy(this.scenePos(drawn));
    if (s.shot) {
      // the launched model faces +Z; its pieces (legs, wings, fins) loop a frame a tick
      s.mesh.quaternion.setFromAxisAngle(UP, Math.atan2(s.face.x, s.face.z));
      if (s.shot.mixer && s.shot.duration) s.shot.mixer.setTime((++s.age / 30) % s.shot.duration);
    } else s.mesh.quaternion.copy(s.q0).premultiply(new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(s.face.x, s.face.z) - s.yaw0));
    if (boom) {
      this.explode(drawn, p, s.vel);
      this.drop(s);
      return false;
    }
    return true;
  }

  // ---- blasts ----------------------------------------------------------------------------------------
  /** radius[0] at the end of the grow frames, radius[1] at the end of the hold frames; height over 100 is a column.
   *  Drawn with the record's blast model when it has loaded: 100 frames played over the blast's life, scaled so the
   *  model's own radius (110) becomes the blast's, and upward by the height as a percentage. */
  blast(o) {
    const column = (o.height || 0) > 100;
    const fx = o.model === undefined ? null : this.ctx.effect('blast', o.model);
    if (fx) { this.blasts.push({ ...o, column, ...this.place3d(fx, 1), f: 0, hit: false }); return; }
    const geo = column ? new THREE.CylinderGeometry(1, 1, 1, 20, 1, true) : new THREE.SphereGeometry(1, 20, 14);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: o.color || 0xff8a2a, transparent: true, opacity: 0.55,
      depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    this.group.add(mesh);
    this.blasts.push({ ...o, column, mesh, f: 0, hit: false });
  }

  grow(b) {
    b.f++;
    const total = b.grow + b.hold;
    if (b.f > total) { this.clear(b); return false; }
    const r = b.f <= b.grow ? b.radius[0] * b.f / b.grow : b.radius[0] + (b.radius[1] - b.radius[0]) * (b.f - b.grow) / Math.max(1, b.hold);
    const u = this.u();
    if (b.fx) {
      const k = r / BLAST_RADIUS * u;
      b.mesh.scale.set(k, k * (b.height || 100) / 100, k);
      b.mesh.position.copy(this.scenePos(b.pos));
      for (const m of b.fx.meshes) pose(m, m.userData.last * b.f / total);
    } else {
      if (b.column) { b.mesh.scale.set(r * u, b.height * u, r * u); b.mesh.position.copy(this.scenePos(b.pos)).add(new THREE.Vector3(0, b.height * u / 2, 0)); }
      else { b.mesh.scale.setScalar(r * u); b.mesh.position.copy(this.scenePos(b.pos)); }
      b.mesh.material.opacity = 0.55 * (1 - 0.6 * b.f / total);
    }
    if (b.attack && !b.hit) {
      const t = this.targetPos(), flat = Math.hypot(t.x - b.pos.x, t.z - b.pos.z);
      const reach = !this.targetOn ? false : b.column ? flat < r + TARGET_RADIUS : b.pos.distanceTo(t) < r + TARGET_RADIUS;
      if (reach) { b.hit = true; this.flash = 6; if (b.v) this.hurt({ down: b.down, v: b.v, dir: t.clone().sub(b.pos) }); this.ctx.say(`Hit: attack ${b.attack}`); }
    }
    return true;
  }
}
