import * as THREE from 'three';

/*
  The player's pistol: a low-poly view-model attached to the camera plus the
  fire/reload/recoil state machine. The Game resolves the actual raycast; this
  class owns ammo, timing, the muzzle position and all the hand animation.

  Semi-auto, magazine of 17, unlimited belt mags (reload always refills).
*/

const MAG_SIZE = 17;
const FIRE_INTERVAL = 0.11; // seconds between shots (cap)
const RELOAD_TIME = 1.9;
const HIP_SPREAD = 0.0055; // radians; none through the sights
const AIM_TIME = 0.14; // seconds to bring the sights up
const TAP_TIME = 0.25; // a shorter right click switches aiming on or off

/** How much closer things look through the sights. */
export const AIM_ZOOM = 1.35;

export class Weapon {
  constructor() {
    this.magSize = MAG_SIZE;
    this.ammo = MAG_SIZE;
    this.reloading = false;
    this._reloadT = 0;
    this._cooldown = 0;
    this._kick = 0; // 0..1 view-model recoil
    this._flash = 0; // 0..1 view-model muzzle flash
    this._trigger = 0;
    this.aiming = false;
    this._aim = 0; // 0 at the hip .. 1 at the eye
    this._aimHeld = -1; // seconds the right button has been down, or -1
    this._wasAiming = false;

    this.group = new THREE.Group();
    this.group.name = 'viewmodel';
    this._restPos = new THREE.Vector3(0.2, -0.2, -0.45);
    this._restRot = new THREE.Euler(0.02, -0.06, 0);
    this._aimPos = new THREE.Vector3(0, -0.046, -0.42); // the sights' tops level with the eye
    this._buildModel();
    this._muzzleWorld = new THREE.Vector3();
  }

  attachTo(camera) {
    camera.add(this.group);
  }

  _buildModel() {
    const gun = new THREE.Group();

    const gunmetal = new THREE.MeshStandardMaterial({ color: 0x23262b, metalness: 0.85, roughness: 0.42 });
    const gripMat = new THREE.MeshStandardMaterial({ color: 0x14161a, metalness: 0.2, roughness: 0.85 });
    const accent = new THREE.MeshStandardMaterial({ color: 0x0c0d10, metalness: 0.6, roughness: 0.5 });

    // slide
    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.28), gunmetal);
    slide.position.set(0, 0, -0.06);
    gun.add(slide);

    // barrel tip / muzzle block
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.05, 0.06), accent);
    barrel.position.set(0, 0, -0.22);
    gun.add(barrel);

    // frame under slide
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.2), accent);
    frame.position.set(0, -0.055, -0.03);
    gun.add(frame);

    // grip (angled)
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.07), gripMat);
    grip.position.set(0, -0.13, 0.06);
    grip.rotation.x = 0.28;
    gun.add(grip);

    // trigger guard
    const guard = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.008, 6, 12, Math.PI), accent);
    guard.position.set(0, -0.075, 0.01);
    guard.rotation.x = Math.PI / 2;
    gun.add(guard);

    // sights: a notch at the back and a bright post at the front, all with their tops at y = 0.046
    for (const x of [-0.0145, 0.0145]) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, 0.014), accent);
      blade.position.set(x, 0.039, 0.065);
      gun.add(blade);
    }
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.014, 0.012), new THREE.MeshBasicMaterial({ color: 0xff7a24 }));
    post.position.set(0, 0.039, -0.185);
    gun.add(post);

    for (const m of gun.children) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
    gun.traverse((o) => (o.frustumCulled = false));

    // muzzle marker (front of the barrel) — used for tracer/flash origin
    this._muzzle = new THREE.Object3D();
    this._muzzle.position.set(0, 0, -0.26);
    gun.add(this._muzzle);

    this._gun = gun;
    this.group.add(gun);
    this.group.position.copy(this._restPos);
    this.group.rotation.copy(this._restRot);
  }

  reset() {
    this.ammo = this.magSize;
    this.reloading = false;
    this._reloadT = 0;
    this._cooldown = 0;
    this._kick = 0;
    this._flash = 0;
    this.lowerSights();
  }

  /* Right button: hold it to aim, or click it to switch aiming on and off
     (a trackpad can't hold the right button and click the left one). */
  pressAim() {
    this._wasAiming = this.aiming;
    this.aiming = true;
    this._aimHeld = 0;
  }

  releaseAim() {
    if (this._aimHeld < 0) return;
    if (this._wasAiming || this._aimHeld > TAP_TIME) this.aiming = false;
    this._aimHeld = -1;
  }

  lowerSights() {
    this.aiming = false;
    this._aimHeld = -1;
  }

  /** How far the sights are up: 0 at the hip, 1 at the eye. */
  get sights() {
    return this._aim * this._aim * (3 - 2 * this._aim);
  }

  get isEmpty() {
    return this.ammo <= 0;
  }

  get isReloading() {
    return this.reloading;
  }

  canFire() {
    return !this.reloading && this.ammo > 0 && this._cooldown <= 0;
  }

  /**
   * Consume a round. Caller must have checked canFire().
   * @returns {{recoilPitch:number, recoilYaw:number, spread:number}}
   */
  fire() {
    this.ammo--;
    this._cooldown = FIRE_INTERVAL;
    this._kick = 1;
    this._flash = 1;
    this._trigger = 1;
    const hip = 1 - this.sights;
    const steady = 0.6 + 0.4 * hip;
    const recoilPitch = (0.017 + Math.random() * 0.006) * steady;
    const recoilYaw = (Math.random() - 0.5) * 0.012 * steady;
    return { recoilPitch, recoilYaw, spread: HIP_SPREAD * hip };
  }

  /** Empty-chamber trigger pull (no round). */
  dryFire() {
    this._trigger = 1;
  }

  startReload() {
    if (this.reloading || this.ammo >= this.magSize) return false;
    this.reloading = true;
    this._reloadT = RELOAD_TIME;
    return true;
  }

  getMuzzleWorldPosition(out = this._muzzleWorld) {
    this._muzzle.getWorldPosition(out);
    return out;
  }

  update(dt) {
    if (this._cooldown > 0) this._cooldown -= dt;
    if (this._trigger > 0) this._trigger = Math.max(0, this._trigger - dt * 14);

    // reload timer + refill at completion
    if (this.reloading) {
      this._reloadT -= dt;
      if (this._reloadT <= 0) {
        this.reloading = false;
        this.ammo = this.magSize;
      }
    }

    // sights come up while aiming, and down for a reload
    if (this._aimHeld >= 0) this._aimHeld += dt;
    const step = dt / AIM_TIME;
    this._aim = Math.max(0, Math.min(1, this._aim + (this.aiming && !this.reloading ? step : -step)));

    // decay view-model recoil + flash
    this._kick += (0 - this._kick) * Math.min(1, dt * 16);
    this._flash = Math.max(0, this._flash - dt * 18);

    this._animate();
  }

  _animate() {
    const g = this.group;
    // start from the rest pose, or the aimed one, or between them
    const aim = this.sights;
    const between = (rest, aimed) => rest + (aimed - rest) * aim;
    let px = between(this._restPos.x, this._aimPos.x);
    let py = between(this._restPos.y, this._aimPos.y);
    let pz = between(this._restPos.z, this._aimPos.z);
    let rx = between(this._restRot.x, 0);
    let ry = between(this._restRot.y, 0);
    let rz = between(this._restRot.z, 0);

    // recoil: gun kicks back and muzzle rises
    pz += this._kick * 0.05;
    py += this._kick * between(0.012, 0.004);
    rx += this._kick * between(0.35, 0.09);

    // trigger finger tick (tiny)
    rx -= this._trigger * 0.01;

    // reload: dip down and cant while swapping mags
    if (this.reloading) {
      const t = 1 - this._reloadT / RELOAD_TIME; // 0..1 progress
      const dip = Math.sin(Math.min(1, t) * Math.PI); // up at ends, down mid
      py -= dip * 0.16;
      px -= dip * 0.04;
      rz += dip * 0.5;
      rx += dip * 0.2;
    }

    g.position.set(px, py, pz);
    g.rotation.set(rx, ry, rz);
  }
}
