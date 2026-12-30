import * as THREE from 'three';
import { Stage } from './Stage.js';
import { Target } from './entities/Target.js';
import { SteelPopper } from './entities/SteelPopper.js';
import { Gunman } from './entities/Gunman.js';

/*
  Stage 2 — "The Holdout". A live-fire scenario: paper targets and a hostage
  (no-shoot), but a gunman is downrange and he shoots back. Use the
  barrels for cover, break his line of sight, and stop the threat before it
  stops you.
*/

export class Stage2 extends Stage {
  /**
   * @param {Object} ctx  { scene, environment, services }
   *   services: { player, sfx, fx, hasLineOfSight, damagePlayer }
   */
  constructor(ctx) {
    super(ctx);
    this.services = ctx.services;
    this.number = 2;
    this.name = 'The Holdout';
    this.description =
      'A gunman is holed up downrange. Break his line of sight behind the barrels, neutralize the threat, and clear the paper — without hitting the hostage.';
    this.parLines = [
      'STOP THE THREAT — down the gunman (he shoots back!)',
      '3 paper targets — 2 rounds each; they turn green when done',
      '1 steel popper — must fall',
      'Hostage no-shoot present — do NOT hit (−10)',
      'Hold [Ctrl] to CROUCH behind the barrels — it breaks his line of sight',
      'Press [F] when finished',
    ];
    this.build();
  }

  build() {
    const bay = this.environment.buildShootingBay({ width: 16, depth: 20, cover: true });
    this._installBay(bay);

    this.playerStart = { x: 0, z: Math.min(bay.bounds.maxZ - 0.8, 2.4) };
    this.playerFacing = 0; // yaw 0 = look downrange (-z)

    const shoot = [
      { x: -4.5, z: -8.0 },
      { x: 3.8, z: -9.2 },
      { x: -1.2, z: -11.5 },
    ];
    const hostages = [
      { x: 0.7, z: -9.6 },
      { x: -3.6, z: -8.6 },
    ];
    const steel = [{ x: 5.2, z: -12.5 }];
    const gunmanPos = { x: 1.5, y: 0, z: -10.6 };

    let id = 0;
    for (const p of shoot) {
      this._addPaper(
        new Target({ position: { x: p.x, y: 0, z: p.z }, rotationY: this.facePlayer(p.x, p.z), id: `t${id++}` })
      );
    }
    for (const p of hostages) {
      this._addPaper(
        new Target({
          position: { x: p.x, y: 0, z: p.z },
          rotationY: this.facePlayer(p.x, p.z),
          noShoot: true,
          id: `h${id++}`,
        })
      );
    }
    for (const s of steel) {
      this._addSteel(
        new SteelPopper({ position: { x: s.x, y: 0, z: s.z }, rotationY: this.facePlayer(s.x, s.z), id: `s${id++}` })
      );
    }

    // --- the gunman -------------------------------------------------
    const svc = this.services;
    const enemyEye = new THREE.Vector3();
    let gunman = null;
    gunman = new Gunman({
      position: gunmanPos,
      rotationY: this.facePlayer(gunmanPos.x, gunmanPos.z),
      getPlayerPosition: () => svc.player.getChestPosition(),
      isPlayerTargetable: () => {
        if (!svc.player.alive || !gunman || !gunman.alive) return false;
        enemyEye.set(gunman.root.position.x, gunman.root.position.y + 1.5, gunman.root.position.z);
        return svc.hasLineOfSight(enemyEye, svc.player.getChestPosition());
      },
      damagePlayer: (amt) => svc.damagePlayer(amt),
      spawnTracer: (from, to, color) => svc.fx.spawnTracer(from, to, color ?? 0xff5a3a),
      spawnMuzzleFlash: (pos) => svc.fx.spawnMuzzleFlash(pos, 0xff7a3a),
      sfx: svc.sfx,
      difficulty: 0.5,
    });
    this._setGunman(gunman);
  }
}
