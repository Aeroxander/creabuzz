// lib/mesh.mjs — original procedural geometry primitives for the HM chibi pack.
//
// These are small, dependency-free flat-shaded mesh builders. The core
// addFace/addLoftY/addRevolve/addTube/addSphere/addBox/addApronPanel helpers were
// adapted from this repository's older villager generator
// (scripts/world-assets/villager/villager.mjs) as a technical base; the chibi
// generator adds prisms, oriented ellipsoids, face decal discs/arcs, ribbons,
// straps and cloth panels. Nothing here is copied from any external asset.

export const DEG = Math.PI / 180;

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (l < 1e-9) throw new Error('cannot normalise a zero-length vector');
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const centroid = (pts) => {
  const c = [0, 0, 0];
  for (const p of pts) {
    c[0] += p[0];
    c[1] += p[1];
    c[2] += p[2];
  }
  return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length];
};

export function createMesh(materials, jointIndexOf) {
  const f32 = Math.fround;
  const prims = materials.map(() => ({ pos: [], nrm: [], joints: [], weights: [], idx: [] }));
  const primByName = new Map(materials.map((m, i) => [m.name, i]));
  const primOf = (mat) => {
    const i = primByName.get(mat);
    if (i === undefined) throw new Error(`unknown material "${mat}"`);
    return prims[i];
  };
  const jointOf = (joint) => {
    const i = jointIndexOf(joint);
    if (i === undefined) throw new Error(`unknown joint "${joint}"`);
    return i;
  };

  // A convex, roughly star-shaped polygon. `inside` is a point inside the solid;
  // the winding is derived from it so every face points away from the interior.
  function addFace(mat, joint, rawPts, inside) {
    const prim = primOf(mat);
    const jointIndex = jointOf(joint);
    const pts = rawPts.map((p) => [p[0], p[1], p[2]]);
    const n = pts.length;
    if (n < 3) throw new Error('face needs at least three points');
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let normal = [nx, ny, nz];
    const length = Math.hypot(normal[0], normal[1], normal[2]);
    if (length < 1e-9) throw new Error(`degenerate face (zero area) on ${mat}/${joint}`);
    normal = [normal[0] / length, normal[1] / length, normal[2] / length];
    const [cx, cy, cz] = centroid(pts);
    if (dot(normal, [cx - inside[0], cy - inside[1], cz - inside[2]]) < 0) {
      pts.reverse();
      normal = [-normal[0], -normal[1], -normal[2]];
    }
    const base = prim.pos.length / 3;
    for (const p of pts) {
      prim.pos.push(f32(p[0]), f32(p[1]), f32(p[2]));
      prim.nrm.push(f32(normal[0]), f32(normal[1]), f32(normal[2]));
      prim.joints.push(jointIndex, 0, 0, 0);
      prim.weights.push(1, 0, 0, 0);
    }
    for (let i = 1; i < n - 1; i++) prim.idx.push(base, base + i, base + i + 1);
  }

  function addFaceFacing(mat, joint, rawPts, outward) {
    const c = centroid(rawPts);
    addFace(mat, joint, rawPts, [c[0] - outward[0], c[1] - outward[1], c[2] - outward[2]]);
  }

  // A flat, convex polygon extruded along `normal` by `thickness`. Front face =
  // pts, back face is inside the character. Used for kerchiefs, cap peaks,
  // pocket flaps, bow tails and other cloth patches.
  function addPrism({ mat, joint, pts, thickness = 0.012, normal, backMat, edgeMat }) {
    const n = unit(normal);
    const back = pts.map((p) => sub(p, scale(n, thickness)));
    const inside = sub(centroid(pts), scale(n, thickness / 2));
    addFace(mat, joint, pts, inside);
    addFace(backMat ?? mat, joint, back, inside);
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      addFace(edgeMat ?? mat, joint, [pts[i], pts[j], back[j], back[i]], inside);
    }
  }

  // Tapered, optionally elliptical multi-ring prism around Y. Front is +Z.
  function addLoftY({ mat, mats, joint, joints, rings, sides = 10, phase = 0, capBottom = true, capTop = true }) {
    if (rings.length < 2) throw new Error('addLoftY needs at least two rings');
    const bandMats = mats ?? rings.slice(0, -1).map(() => mat);
    const bandJoints = joints ?? rings.slice(0, -1).map(() => joint);
    if (bandMats.length !== rings.length - 1) throw new Error('addLoftY: one material per band is required');
    if (bandJoints.length !== rings.length - 1) throw new Error('addLoftY: one joint per band is required');
    const loops = rings.map((ring) => {
      const cx = ring.cx ?? 0;
      const cz = ring.cz ?? 0;
      return Array.from({ length: sides }, (_, i) => {
        const a = phase + (i / sides) * Math.PI * 2;
        return [cx + Math.cos(a) * ring.rx, ring.y, cz + Math.sin(a) * ring.rz];
      });
    });
    for (let b = 0; b < rings.length - 1; b++) {
      const a = rings[b];
      const c = rings[b + 1];
      const inside = [((a.cx ?? 0) + (c.cx ?? 0)) / 2, (a.y + c.y) / 2, ((a.cz ?? 0) + (c.cz ?? 0)) / 2];
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        addFace(bandMats[b], bandJoints[b], [loops[b][i], loops[b][j], loops[b + 1][j], loops[b + 1][i]], inside);
      }
    }
    if (capBottom) {
      const a = rings[0];
      const c = rings[1];
      addFace(bandMats[0], bandJoints[0], loops[0], [((a.cx ?? 0) + (c.cx ?? 0)) / 2, (a.y + c.y) / 2, ((a.cz ?? 0) + (c.cz ?? 0)) / 2]);
    }
    if (capTop) {
      const last = rings.length - 1;
      const a = rings[last - 1];
      const c = rings[last];
      addFace(bandMats[last - 1], bandJoints[last - 1], loops[last], [((a.cx ?? 0) + (c.cx ?? 0)) / 2, (a.y + c.y) / 2, ((a.cz ?? 0) + (c.cz ?? 0)) / 2]);
    }
  }

  // Surface of revolution around Y. `profile` is an open outline of { r, y }
  // points from top to bottom; r = 0 makes a pole. mats/joints per band.
  function addRevolve({ mat, mats, joint, joints, profile, sides = 14, phase = 0, center = [0, 0] }) {
    const bandMats = mats ?? profile.slice(0, -1).map(() => mat);
    const bandJoints = joints ?? profile.slice(0, -1).map(() => joint);
    if (bandMats.length !== profile.length - 1) throw new Error('addRevolve: one material per band is required');
    if (bandJoints.length !== profile.length - 1) throw new Error('addRevolve: one joint per band is required');
    const rings = profile.map((p) => {
      if (p.r > 1e-9) {
        return {
          ring: Array.from({ length: sides }, (_, i) => {
            const a = phase + (i / sides) * Math.PI * 2;
            return [center[0] + Math.cos(a) * p.r, p.y, center[1] + Math.sin(a) * p.r];
          }),
        };
      }
      return { pole: [center[0], p.y, center[1]] };
    });
    for (let b = 0; b < profile.length - 1; b++) {
      const A = rings[b];
      const B = rings[b + 1];
      const inside = [center[0], (profile[b].y + profile[b + 1].y) / 2, center[1]];
      if (A.ring && B.ring) {
        for (let i = 0; i < sides; i++) {
          const j = (i + 1) % sides;
          addFace(bandMats[b], bandJoints[b], [A.ring[i], A.ring[j], B.ring[j], B.ring[i]], inside);
        }
      } else if (A.ring && B.pole) {
        for (let i = 0; i < sides; i++) addFace(bandMats[b], bandJoints[b], [A.ring[i], A.ring[(i + 1) % sides], B.pole], inside);
      } else if (A.pole && B.ring) {
        for (let i = 0; i < sides; i++) addFace(bandMats[b], bandJoints[b], [A.pole, B.ring[(i + 1) % sides], B.ring[i]], inside);
      }
    }
  }

  // Tapered round tube between two arbitrary points.
  function addTube({ mat, joint, a, b, rA, rB = rA, sides = 8, phase = 0, capStart = true, capEnd = true }) {
    const axis = unit(sub(b, a));
    const helper = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = unit(cross(axis, helper));
    const v = cross(axis, u);
    const ring = (origin, radius) =>
      Array.from({ length: sides }, (_, i) => {
        const ang = phase + (i / sides) * Math.PI * 2;
        const ca = Math.cos(ang) * radius;
        const sa = Math.sin(ang) * radius;
        return [origin[0] + u[0] * ca + v[0] * sa, origin[1] + u[1] * ca + v[1] * sa, origin[2] + u[2] * ca + v[2] * sa];
      });
    const ringA = ring(a, rA);
    const ringB = ring(b, rB);
    const inside = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      addFace(mat, joint, [ringA[i], ringA[j], ringB[j], ringB[i]], inside);
    }
    if (capStart) addFace(mat, joint, ringA, inside);
    if (capEnd) addFace(mat, joint, ringB, inside);
  }

  // Axis-aligned-in-local-space ellipsoid rotated by Euler degrees (Rz*Ry*Rx).
  function addOval({ mat, joint, center, radii, rot = [0, 0, 0], segments = 10, bands = 5, phase = 0 }) {
    const [cx, cy, cz] = center;
    const [rx, ry, rz] = radii;
    const [rxd, ryd, rzd] = rot.map((d) => d * DEG);
    const cr = Math.cos(rxd);
    const sr = Math.sin(rxd);
    const cp = Math.cos(ryd);
    const sp = Math.sin(ryd);
    const cyw = Math.cos(rzd);
    const syw = Math.sin(rzd);
    const place = ([x, y, z]) => {
      const y1 = y * cr - z * sr;
      const z1 = y * sr + z * cr;
      const x2 = x * cp + z1 * sp;
      const z2 = -x * sp + z1 * cp;
      const x3 = x2 * cyw - y1 * syw;
      const y3 = x2 * syw + y1 * cyw;
      return [cx + x3, cy + y3, cz + z2];
    };
    const point = (lat, a) => place([rx * Math.cos(lat) * Math.cos(a), ry * Math.sin(lat), rz * Math.cos(lat) * Math.sin(a)]);
    for (let k = 0; k < bands; k++) {
      const lat0 = -Math.PI / 2 + (k / bands) * Math.PI;
      const lat1 = -Math.PI / 2 + ((k + 1) / bands) * Math.PI;
      for (let i = 0; i < segments; i++) {
        const a0 = phase + (i / segments) * Math.PI * 2;
        const a1 = phase + ((i + 1) / segments) * Math.PI * 2;
        if (k === 0) {
          addFace(mat, joint, [place([0, -ry, 0]), point(lat1, a0), point(lat1, a1)], center);
        } else if (k === bands - 1) {
          addFace(mat, joint, [point(lat0, a0), point(lat0, a1), place([0, ry, 0])], center);
        } else {
          addFace(mat, joint, [point(lat0, a0), point(lat0, a1), point(lat1, a1), point(lat1, a0)], center);
        }
      }
    }
  }

  // Ellipsoid aligned to three arbitrary axes: u (width), v (height), n (depth).
  function addOvalAxes({ mat, joint, center, axes, radii, segments = 10, bands = 4, phase = 0 }) {
    const [u, v, n] = axes;
    const [ru, rv, rn] = radii;
    const point = (lat, a) => [
      center[0] + u[0] * ru * Math.cos(lat) * Math.cos(a) + v[0] * rv * Math.sin(lat) + n[0] * rn * Math.cos(lat) * Math.sin(a),
      center[1] + u[1] * ru * Math.cos(lat) * Math.cos(a) + v[1] * rv * Math.sin(lat) + n[1] * rn * Math.cos(lat) * Math.sin(a),
      center[2] + u[2] * ru * Math.cos(lat) * Math.cos(a) + v[2] * rv * Math.sin(lat) + n[2] * rn * Math.cos(lat) * Math.sin(a),
    ];
    const low = [center[0] - v[0] * rv, center[1] - v[1] * rv, center[2] - v[2] * rv];
    const high = [center[0] + v[0] * rv, center[1] + v[1] * rv, center[2] + v[2] * rv];
    for (let k = 0; k < bands; k++) {
      const lat0 = -Math.PI / 2 + (k / bands) * Math.PI;
      const lat1 = -Math.PI / 2 + ((k + 1) / bands) * Math.PI;
      for (let i = 0; i < segments; i++) {
        const a0 = phase + (i / segments) * Math.PI * 2;
        const a1 = phase + ((i + 1) / segments) * Math.PI * 2;
        if (k === 0) addFace(mat, joint, [low, point(lat1, a0), point(lat1, a1)], center);
        else if (k === bands - 1) addFace(mat, joint, [point(lat0, a0), point(lat0, a1), high], center);
        else addFace(mat, joint, [point(lat0, a0), point(lat0, a1), point(lat1, a1), point(lat1, a0)], center);
      }
    }
  }

  // Oriented box. Rotation is Rz(roll) * Ry(yaw) * Rx(pitch), then translation.
  function addBox({ mat, joint, center, size, roll = 0, pitch = 0, yaw = 0 }) {
    const [cx, cy, cz] = center;
    const [hx, hy, hz] = size.map((s) => s / 2);
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cyw = Math.cos(yaw);
    const syw = Math.sin(yaw);
    const place = ([x, y, z]) => {
      const y1 = y * cp - z * sp;
      const z1 = y * sp + z * cp;
      const x2 = x * cyw + z1 * syw;
      const z2 = -x * syw + z1 * cyw;
      const x3 = x2 * cr - y1 * sr;
      const y3 = x2 * sr + y1 * cr;
      return [cx + x3, cy + y3, cz + z2];
    };
    const corners = [];
    for (let i = 0; i < 8; i++) corners.push(place([i & 4 ? hx : -hx, i & 2 ? hy : -hy, i & 1 ? hz : -hz]));
    const faces = [
      [4, 5, 7, 6],
      [0, 2, 3, 1],
      [2, 3, 7, 6],
      [0, 1, 5, 4],
      [1, 3, 7, 5],
      [0, 4, 6, 2],
    ];
    for (const face of faces) addFace(mat, joint, face.map((i) => corners[i]), center);
  }

  // Thin curved panel hugging an ellipse in XZ: rows bottom -> top
  // ({ y, rx, rz, cz? }), angles in radians from +Z toward +X.
  function addPanel({ mat, joint, rows, angles, thickness = 0.012, pad = 0, matInner, capRows = true }) {
    const cols = angles.length;
    const outer = [];
    const inner = [];
    const normals = [];
    const tangents = [];
    for (const row of rows) {
      const o = [];
      const inn = [];
      const nrm = [];
      const tan = [];
      for (const a of angles) {
        const px = Math.sin(a);
        const pz = Math.cos(a);
        const p = [row.rx * px, row.y, (row.cz ?? 0) + row.rz * pz];
        const n = unit([px / row.rx, 0, pz / row.rz]);
        o.push(p);
        inn.push([p[0] - n[0] * thickness, p[1], p[2] - n[2] * thickness]);
        nrm.push(n);
        tan.push([pz, 0, -px]);
      }
      outer.push(o);
      inner.push(inn);
      normals.push(nrm);
      tangents.push(tan);
    }
    void pad;
    const rowCount = rows.length;
    for (let i = 0; i < rowCount - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const hint = unit([
          normals[i][j][0] + normals[i + 1][j][0] + normals[i][j + 1][0] + normals[i + 1][j + 1][0],
          0,
          normals[i][j][2] + normals[i + 1][j][2] + normals[i][j + 1][2] + normals[i + 1][j + 1][2],
        ]);
        addFaceFacing(mat, joint, [outer[i][j], outer[i][j + 1], outer[i + 1][j + 1], outer[i + 1][j]], hint);
        addFaceFacing(matInner ?? mat, joint, [inner[i][j], inner[i + 1][j], inner[i + 1][j + 1], inner[i][j + 1]], [-hint[0], 0, -hint[2]]);
      }
    }
    if (capRows) {
      for (let j = 0; j < cols - 1; j++) {
        addFaceFacing(mat, joint, [outer[rowCount - 1][j], inner[rowCount - 1][j], inner[rowCount - 1][j + 1], outer[rowCount - 1][j + 1]], [0, 1, 0]);
        addFaceFacing(mat, joint, [outer[0][j], outer[0][j + 1], inner[0][j + 1], inner[0][j]], [0, -1, 0]);
      }
    }
    for (let i = 0; i < rowCount - 1; i++) {
      const left = tangents[i][0];
      addFaceFacing(mat, joint, [outer[i][0], inner[i][0], inner[i + 1][0], outer[i + 1][0]], [-left[0], 0, -left[2]]);
      const right = tangents[i][cols - 1];
      addFaceFacing(mat, joint, [outer[i][cols - 1], outer[i + 1][cols - 1], inner[i + 1][cols - 1], inner[i][cols - 1]], [right[0], 0, right[2]]);
    }
  }

  // Flat ellipse decal in the tangent plane (u, v); normal = u x v.
  function addDisc({ mat, joint, center, u, v, ru, rv, sides = 14, rotation = 0, bulge = 0 }) {
    const n = unit(cross(u, v));
    const cr = Math.cos(rotation);
    const sr = Math.sin(rotation);
    const uu = add(scale(u, cr), scale(v, sr));
    const vv = add(scale(u, -sr), scale(v, cr));
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const p = add(center, add(scale(uu, Math.cos(a) * ru), scale(vv, Math.sin(a) * rv)));
      pts.push(bulge ? add(p, scale(n, bulge * Math.cos((i / sides) * Math.PI * 2))) : p);
    }
    addFaceFacing(mat, joint, pts, n);
  }

  // Curved band between two radii in the tangent plane (eyebrows, smiles).
  function addArcBand({ mat, joint, center, u, v, rOuter, rInner, a0, a1, segments = 8 }) {
    const n = unit(cross(u, v));
    for (let i = 0; i < segments; i++) {
      const t0 = (a0 + ((a1 - a0) * i) / segments) * DEG;
      const t1 = (a0 + ((a1 - a0) * (i + 1)) / segments) * DEG;
      const ring = (r, t) => add(center, add(scale(u, Math.cos(t) * r), scale(v, Math.sin(t) * r)));
      addFace(mat, joint, [ring(rOuter, t0), ring(rOuter, t1), ring(rInner, t1), ring(rInner, t0)], sub(center, scale(n, 0.01)));
    }
  }

  // Swept rectangular ribbon along a 3D path (shoulder straps, bag straps).
  // `widthDir` is the constant width axis; per-station normals use the local
  // tangent, so the strap follows a curved torso without gaps.
  function addStrap({ mat, joint, path, width = 0.045, thickness = 0.014, widthDir = [1, 0, 0], endCaps = true }) {
    const wd = unit(widthDir);
    const stations = [];
    for (let i = 0; i < path.length; i++) {
      const prev = path[Math.max(0, i - 1)];
      const next = path[Math.min(path.length - 1, i + 1)];
      const tangent = unit(sub(next, prev));
      let nrm = cross(tangent, wd);
      if (Math.hypot(nrm[0], nrm[1], nrm[2]) < 1e-6) nrm = [0, 0, 1];
      nrm = unit(nrm);
      const p = path[i];
      const hw = scale(wd, width / 2);
      const ht = scale(nrm, thickness / 2);
      stations.push([
        add(add(p, hw), ht),
        add(sub(p, hw), ht),
        sub(sub(p, hw), ht),
        sub(add(p, hw), ht),
      ]);
    }
    for (let i = 0; i < stations.length - 1; i++) {
      const A = stations[i];
      const B = stations[i + 1];
      const inside = scale(add(path[i], path[i + 1]), 0.5);
      for (let k = 0; k < 4; k++) {
        const k2 = (k + 1) % 4;
        try {
          addFace(mat, joint, [A[k], A[k2], B[k2], B[k]], inside);
        } catch (error) {
          throw new Error(`addStrap segment ${i} side ${k}: ${error.message}; A=${JSON.stringify(A)} B=${JSON.stringify(B)}`);
        }
      }
    }
    if (endCaps) {
      const insideFirst = add(path[0], scale(sub(path[0], path[1]), 0.2));
      const insideLast = add(path[path.length - 1], scale(sub(path[path.length - 1], path[path.length - 2]), 0.2));
      addFace(mat, joint, stations[0], insideFirst);
      addFace(mat, joint, stations[stations.length - 1], insideLast);
    }
  }

  // Torus (collar bands, bell loops, tag rings). `axis` is the ring's normal
  // (e.g. the neck direction); `rRadial`/`rAxial` are the two half-axes of the
  // minor ellipse, so a collar can be a flat-ish band while a ring is round.
  function addTorus({ mat, joint, center, axis = [0, 1, 0], r = 0.1, rRadial = 0.02, rAxial = rRadial, sides = 16, tubeSides = 6, phase = 0 }) {
    const n = unit(axis);
    const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = unit(cross(n, helper));
    const v = cross(n, u);
    const point = (a, b) => {
      const radial = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
      const ring = add(center, scale(radial, r));
      return add(ring, add(scale(radial, Math.cos(b) * rRadial), scale(n, Math.sin(b) * rAxial)));
    };
    for (let i = 0; i < sides; i++) {
      const a0 = phase + (i / sides) * Math.PI * 2;
      const a1 = phase + ((i + 1) / sides) * Math.PI * 2;
      const ringCenter = add(center, scale(add(scale(u, Math.cos((a0 + a1) / 2)), scale(v, Math.sin((a0 + a1) / 2))), r));
      for (let j = 0; j < tubeSides; j++) {
        const b0 = (j / tubeSides) * Math.PI * 2;
        const b1 = ((j + 1) / tubeSides) * Math.PI * 2;
        addFace(mat, joint, [point(a0, b0), point(a1, b0), point(a1, b1), point(a0, b1)], ringCenter);
      }
    }
  }

  return { prims, addFace, addFaceFacing, addPrism, addLoftY, addRevolve, addTube, addOval, addOvalAxes, addBox, addPanel, addDisc, addArcBand, addStrap, addTorus };
}
