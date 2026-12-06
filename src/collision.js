/**
 * Simple 2D collider set for the walkable world: rotated boxes (buildings),
 * line segments (fences) and circles (trees, wells). Entities are pushed out
 * of anything they overlap, which gives natural sliding along walls.
 *
 * The world holds well under a thousand colliders, so a linear sweep with a
 * cheap broad-phase reject is far simpler and fast enough.
 */
export class CollisionWorld {
  constructor() {
    this.items = [];
  }

  /** Rotated rectangle, centred, half extents hw (local X) and hd (local Z). */
  addBox(cx, cz, hw, hd, rot) {
    this.items.push({
      t: 0,
      cx,
      cz,
      hw,
      hd,
      cos: Math.cos(rot),
      sin: Math.sin(rot),
      bound: Math.hypot(hw, hd),
    });
  }

  addSegment(x1, z1, x2, z2, r) {
    this.items.push({
      t: 1,
      x1,
      z1,
      x2,
      z2,
      r,
      bound: Math.hypot(x2 - x1, z2 - z1) * 0.5 + r,
      mx: (x1 + x2) * 0.5,
      mz: (z1 + z2) * 0.5,
    });
  }

  addCircle(cx, cz, r) {
    this.items.push({ t: 2, cx, cz, r, bound: r });
  }

  /**
   * Push a point out of every collider it overlaps.
   * @param {{x:number, z:number}} p mutated in place
   * @param {number} radius body radius
   * @returns {boolean} true if anything was hit
   */
  resolve(p, radius) {
    let hit = false;

    for (let i = 0; i < this.items.length; i++) {
      const c = this.items[i];

      if (c.t === 0) {
        const dx = p.x - c.cx;
        const dz = p.z - c.cz;
        const reach = c.bound + radius;
        if (dx * dx + dz * dz > reach * reach) continue;

        // World -> box local space.
        const lx = dx * c.cos - dz * c.sin;
        const lz = dx * c.sin + dz * c.cos;
        const ex = c.hw + radius;
        const ez = c.hd + radius;
        if (Math.abs(lx) >= ex || Math.abs(lz) >= ez) continue;

        // Eject along the axis of least penetration.
        const px = ex - Math.abs(lx);
        const pz = ez - Math.abs(lz);
        let ox = 0;
        let oz = 0;
        if (px < pz) ox = Math.sign(lx || 1) * px;
        else oz = Math.sign(lz || 1) * pz;

        p.x += ox * c.cos + oz * c.sin;
        p.z += -ox * c.sin + oz * c.cos;
        hit = true;
      } else if (c.t === 1) {
        const dx = p.x - c.mx;
        const dz = p.z - c.mz;
        const reach = c.bound + radius;
        if (dx * dx + dz * dz > reach * reach) continue;

        const vx = c.x2 - c.x1;
        const vz = c.z2 - c.z1;
        const len2 = vx * vx + vz * vz || 1;
        let t = ((p.x - c.x1) * vx + (p.z - c.z1) * vz) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;

        const qx = c.x1 + vx * t;
        const qz = c.z1 + vz * t;
        let ex = p.x - qx;
        let ez = p.z - qz;
        const d = Math.hypot(ex, ez);
        const minD = c.r + radius;
        if (d >= minD) continue;

        if (d < 1e-5) {
          ex = 1;
          ez = 0;
        } else {
          ex /= d;
          ez /= d;
        }
        const push = minD - d;
        p.x += ex * push;
        p.z += ez * push;
        hit = true;
      } else {
        const dx = p.x - c.cx;
        const dz = p.z - c.cz;
        const minD = c.r + radius;
        if (dx * dx + dz * dz >= minD * minD) continue;

        const d = Math.hypot(dx, dz);
        if (d < 1e-5) {
          p.x += minD;
          hit = true;
          continue;
        }
        const push = (minD - d) / d;
        p.x += dx * push;
        p.z += dz * push;
        hit = true;
      }
    }

    return hit;
  }
}
