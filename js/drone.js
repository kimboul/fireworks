import * as THREE from 'three';

const WORLD = {
  minX: -20,
  maxX: 20,
  minY: 4.4,
  maxY: 26,
  minZ: -0.4,
  maxZ: 18,
};

export function createDroneCamera({ camera, rockets, isMobile }) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const keys = new Set();
  const state = {
    mode: 'fpv',
    pos: new THREE.Vector3(0, 8.2, 16),
    vel: new THREE.Vector3(0, 0, -6),
    yaw: Math.PI,
    pitch: -0.08,
    roll: 0,
    speed: 6.5,
    target: new THREE.Vector3(0, 16, -2),
    maneuverUntil: 0,
    lastManual: -999,
    pendingManual: false,
    dragging: false,
    shake: 0,
  };

  const widePos = new THREE.Vector3(0, 7.2, 28);
  const look = new THREE.Vector3();
  const desired = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();

  function clampPos(p) {
    p.x = THREE.MathUtils.clamp(p.x, WORLD.minX, WORLD.maxX);
    p.y = THREE.MathUtils.clamp(p.y, WORLD.minY, WORLD.maxY);
    const minZ = p.y > 13.2 ? -8.5 : WORLD.minZ;
    p.z = THREE.MathUtils.clamp(p.z, minZ, WORLD.maxZ);
  }

  function pickTarget(time) {
    let best = null;
    let bestScore = 1e9;
    for (const r of rockets) {
      const remain = Math.max(0.15, Math.min(1.6, (r.dest.y - r.pos.y) / Math.max(4, r.vel.y)));
      const px = r.pos.x + r.vel.x * remain;
      const py = r.pos.y + r.vel.y * remain;
      const pz = r.pos.z + r.vel.z * remain;
      const dist = state.pos.distanceTo(r.pos);
      const score = Math.abs(remain - dist / Math.max(4, state.speed)) + dist * 0.02;
      if (score < bestScore) {
        bestScore = score;
        best = { x: px, y: py, z: pz, remain };
      }
    }
    if (best) {
      state.target.set(best.x, best.y, best.z);
    } else if (time > state.maneuverUntil) {
      state.target.set(
        THREE.MathUtils.randFloat(-12, 12),
        THREE.MathUtils.randFloat(8, 20),
        THREE.MathUtils.randFloat(1, 12)
      );
      state.maneuverUntil = time + THREE.MathUtils.randFloat(2.2, 4.2);
    }
    clampPos(state.target);
  }

  function applyOrientation() {
    const cy = Math.cos(state.yaw);
    const sy = Math.sin(state.yaw);
    const cp = Math.cos(state.pitch);
    const sp = Math.sin(state.pitch);
    forward.set(sy * cp, sp, cy * cp).normalize();
    right.set(cy, 0, -sy).normalize();
    camera.position.copy(state.pos);
    if (!reduced) {
      camera.position.x += Math.sin(state.shake * 37.1) * 0.035;
      camera.position.y += Math.sin(state.shake * 41.7) * 0.028;
      camera.position.z += Math.cos(state.shake * 29.3) * 0.03;
    }
    look.copy(camera.position).add(forward);
    camera.up.set(Math.sin(state.roll), Math.cos(state.roll), 0);
    camera.lookAt(look);
  }

  function updateWide(time) {
    camera.up.set(0, 1, 0);
    camera.fov = THREE.MathUtils.lerp(camera.fov, 55, 0.08);
    camera.updateProjectionMatrix();
    camera.position.set(Math.sin(time * 0.07) * 0.6, 7.2, 28);
    camera.lookAt(0, 10.5, 0);
  }

  function updateReduced(dt, time) {
    const a = time * 0.12;
    state.pos.set(Math.sin(a) * 16, 9.2 + Math.sin(time * 0.2) * 0.6, 10 + Math.cos(a) * 8);
    clampPos(state.pos);
    camera.up.set(0, 1, 0);
    camera.position.copy(state.pos);
    camera.lookAt(0, 12, -1);
    camera.fov = THREE.MathUtils.lerp(camera.fov, 56, 0.08);
    camera.updateProjectionMatrix();
    state.speed = 3;
  }

  function updateFpv(dt, time) {
    if (state.pendingManual) {
      state.lastManual = time;
      state.pendingManual = false;
    }
    const manual = time - state.lastManual < 3.2 || state.dragging || keys.size > 0;
    if (!manual) pickTarget(time);

    if (keys.has('KeyA') || keys.has('ArrowLeft')) state.yaw += 1.15 * dt;
    if (keys.has('KeyD') || keys.has('ArrowRight')) state.yaw -= 1.15 * dt;
    if (keys.has('KeyW') || keys.has('ArrowUp')) state.pitch += 0.7 * dt;
    if (keys.has('KeyS') || keys.has('ArrowDown')) state.pitch -= 0.7 * dt;
    if (keys.size) state.lastManual = time;

    if (!manual) {
      desired.copy(state.target).sub(state.pos);
      const dist = desired.length();
      desired.normalize();
      const targetYaw = Math.atan2(desired.x, desired.z);
      let dyaw = targetYaw - state.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const yawStep = THREE.MathUtils.clamp(dyaw, -1.3 * dt, 1.3 * dt);
      state.yaw += yawStep;
      const targetPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(desired.y, -1, 1)) - 0.06, -0.42, 0.38);
      state.pitch += (targetPitch - state.pitch) * Math.min(1, 2.4 * dt);
      const targetRoll = THREE.MathUtils.clamp(-dyaw * 0.55, -0.38, 0.38);
      state.roll += (targetRoll - state.roll) * Math.min(1, 3.2 * dt);

      const dive = Math.sin(time * 0.23) > 0.72;
      const climb = Math.sin(time * 0.19 + 1.7) > 0.78;
      let cruise = dist < 8 ? 9.4 : 6.4;
      if (dive) cruise = 10.2;
      if (climb) cruise = 5.4;
      if (isMobile) cruise *= 0.86;
      state.speed += (cruise - state.speed) * Math.min(1, 1.6 * dt);
      if (dive) state.pitch += (-0.18 - state.pitch) * 0.8 * dt;
      if (climb) state.pitch += (0.16 - state.pitch) * 0.8 * dt;
    } else {
      state.roll += (0 - state.roll) * Math.min(1, 2.4 * dt);
      state.speed += (7.2 - state.speed) * Math.min(1, 1.4 * dt);
    }

    state.pitch = THREE.MathUtils.clamp(state.pitch, -0.48, 0.4);
    applyOrientation();
    state.vel.copy(forward).multiplyScalar(state.speed);
    state.pos.addScaledVector(state.vel, dt);
    clampPos(state.pos);
    if (state.pos.y <= WORLD.minY + 0.05 && state.vel.y < 0) state.pitch = Math.max(state.pitch, 0.04);
    state.shake += dt;
    applyOrientation();

    const fovTarget = 54 + THREE.MathUtils.clamp((state.speed - 5) * 2.1, 0, 12);
    camera.fov = THREE.MathUtils.lerp(camera.fov, fovTarget, 0.08);
    camera.updateProjectionMatrix();
  }

  function update(dt, time) {
    if (state.mode === 'wide') {
      updateWide(time);
      return 0;
    }
    if (reduced) {
      updateReduced(dt, time);
      return state.speed;
    }
    updateFpv(dt, time);
    return state.speed;
  }

  function setMode(mode) {
    state.mode = mode === 'wide' ? 'wide' : 'fpv';
    if (state.mode === 'wide') {
      camera.up.set(0, 1, 0);
      camera.position.copy(widePos);
      camera.lookAt(0, 10.5, 0);
    }
  }

  function steer(dx, dy) {
    state.yaw -= dx * 0.0055;
    state.pitch -= dy * 0.0042;
    state.pitch = THREE.MathUtils.clamp(state.pitch, -0.48, 0.4);
    state.pendingManual = true;
    state.dragging = true;
  }

  function endDrag() {
    state.dragging = false;
    state.pendingManual = true;
  }

  addEventListener('keydown', (e) => {
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      keys.add(e.code);
      e.preventDefault();
    }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));

  applyOrientation();

  return {
    update,
    setMode,
    getMode: () => state.mode,
    steer,
    endDrag,
    getSpeed: () => state.speed,
    reduced,
  };
}
