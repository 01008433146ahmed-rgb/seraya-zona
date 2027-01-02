// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Stage 4: Zero-Dependency Binary glTF 2.0 (.glb)
// Local Asset Loader (Offline VK Play Compatible, Zero External Libraries!)
// Parses .glb (JSON + BIN chunks, POSITION/NORMAL/COLOR_0/indices/TRS) directly
// into our 11-float PBR Vertex format & articulated UnitRig3D structure.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D } from './meshBuilder.js?v=ee37263543a9';

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const TYPE_COMPONENTS = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16
};

function readAccessor(gltf, binView, accIdx) {
  const acc = gltf.accessors?.[accIdx];
  if (!acc) return null;
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) return null;

  const compCount = TYPE_COMPONENTS[acc.type] || 1;
  const count = acc.count || 0;
  const baseOff = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const compType = acc.componentType;
  const bytesPerComp = compType === 5126 || compType === 5125 ? 4 : compType === 5123 || compType === 5122 ? 2 : 1;
  const stride = bv.byteStride || (compCount * bytesPerComp);

  const out = new Float32Array(count * compCount);
  for (let i = 0; i < count; i++) {
    const off = baseOff + i * stride;
    for (let c = 0; c < compCount; c++) {
      const p = off + c * bytesPerComp;
      let val = 0;
      if (compType === 5126) val = binView.getFloat32(p, true);
      else if (compType === 5125) val = binView.getUint32(p, true);
      else if (compType === 5123) val = binView.getUint16(p, true);
      else if (compType === 5122) val = binView.getInt16(p, true);
      else if (compType === 5121) val = binView.getUint8(p);
      else if (compType === 5120) val = binView.getInt8(p);
      if (acc.normalized) {
        if (compType === 5121) val /= 255;
        else if (compType === 5123) val /= 65535;
      }
      out[i * compCount + c] = val;
    }
  }
  return { data: out, compCount, count };
}

/**
 * Parse a binary glTF 2.0 (.glb) ArrayBuffer into a ready-to-render UnitRig3D!
 */
export function parseGlbToUnitRig3D(arrayBuffer, typeId = 'custom', targetMaxSpan = 1.68) {
  if (!arrayBuffer || arrayBuffer.byteLength < 20) {
    throw new Error('glb_too_short');
  }
  const dv = new DataView(arrayBuffer);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  if (magic !== GLB_MAGIC || version !== 2) {
    throw new Error('invalid_glb_header');
  }

  let offset = 12;
  let gltf = null;
  let binView = null;
  const totalLen = Math.min(arrayBuffer.byteLength, dv.getUint32(8, true));

  while (offset + 8 <= totalLen) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLen > totalLen) break;
    if (chunkType === CHUNK_JSON) {
      const txt = new TextDecoder('utf-8').decode(new Uint8Array(arrayBuffer, offset, chunkLen));
      gltf = JSON.parse(txt);
    } else if (chunkType === CHUNK_BIN) {
      binView = new DataView(arrayBuffer, offset, chunkLen);
    }
    offset += chunkLen;
  }

  if (!gltf || !binView || !Array.isArray(gltf.meshes) || gltf.meshes.length === 0) {
    throw new Error('glb_missing_mesh_chunks');
  }

  // First pass: measure bounding box across all meshes to normalize onto tactical tile scale
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const extracted = [];

  for (let mi = 0; mi < gltf.meshes.length; mi++) {
    const mesh = gltf.meshes[mi];
    const mName = String(mesh.name || `mesh_${mi}`).toLowerCase();
    const prims = mesh.primitives || [];
    const tris = [];
    for (let pi = 0; pi < prims.length; pi++) {
      const pr = prims[pi];
      if (pr.mode !== undefined && pr.mode !== 4) continue; // Triangles only
      const posAcc = readAccessor(gltf, binView, pr.attributes?.POSITION);
      if (!posAcc) continue;
      const normAcc = pr.attributes?.NORMAL != null ? readAccessor(gltf, binView, pr.attributes.NORMAL) : null;
      const colAcc = pr.attributes?.COLOR_0 != null ? readAccessor(gltf, binView, pr.attributes.COLOR_0) : null;
      const idxAcc = pr.indices != null ? readAccessor(gltf, binView, pr.indices) : null;

      const mat = pr.material != null ? gltf.materials?.[pr.material] : null;
      const pbr = mat?.pbrMetallicRoughness || {};
      const baseCol = Array.isArray(pbr.baseColorFactor) ? pbr.baseColorFactor : [0.34, 0.36, 0.30, 1];
      const spec = 1.0 - (pbr.roughnessFactor ?? 0.65) * 0.7;

      const idxCount = idxAcc ? idxAcc.count : posAcc.count;
      for (let i = 0; i < posAcc.count; i++) {
        const x = posAcc.data[i * 3];
        const y = posAcc.data[i * 3 + 1];
        const z = posAcc.data[i * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      tris.push({ posAcc, normAcc, colAcc, idxAcc, idxCount, baseCol, spec });
    }
    if (tris.length > 0) extracted.push({ name: mName, tris });
  }

  if (!extracted.length || !Number.isFinite(minX)) {
    throw new Error('glb_empty_geometry');
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;
  const maxSpan = Math.max(spanX, spanY, spanZ, 0.001);
  const scale = targetMaxSpan / maxSpan;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;

  const rigNodes = [];
  for (let ei = 0; ei < extracted.length; ei++) {
    const entry = extracted[ei];
    const mb = new MeshBuilder3D();
    for (let ti = 0; ti < entry.tris.length; ti++) {
      const { posAcc, normAcc, colAcc, idxAcc, idxCount, baseCol, spec } = entry.tris[ti];
      const getPos = (vi) => [
        (posAcc.data[vi * 3] - cx) * scale,
        (posAcc.data[vi * 3 + 1] - minY) * scale,
        (posAcc.data[vi * 3 + 2] - cz) * scale
      ];
      const getCol = (vi) => {
        if (!colAcc) return [baseCol[0], baseCol[1], baseCol[2]];
        const c = colAcc.compCount;
        return [
          colAcc.data[vi * c] * baseCol[0],
          colAcc.data[vi * c + 1] * baseCol[1],
          colAcc.data[vi * c + 2] * baseCol[2]
        ];
      };
      for (let i = 0; i + 2 < idxCount; i += 3) {
        const i0 = idxAcc ? (idxAcc.data[i] | 0) : i;
        const i1 = idxAcc ? (idxAcc.data[i + 1] | 0) : i + 1;
        const i2 = idxAcc ? (idxAcc.data[i + 2] | 0) : i + 2;
        const p0 = getPos(i0);
        const p1 = getPos(i1);
        const p2 = getPos(i2);
        if (normAcc) {
          const c0 = getCol(i0), c1 = getCol(i1), c2 = getCol(i2);
          mb.pushVertex(p0[0], p0[1], p0[2], normAcc.data[i0 * 3], normAcc.data[i0 * 3 + 1], normAcc.data[i0 * 3 + 2], c0, spec, 0.35);
          mb.pushVertex(p1[0], p1[1], p1[2], normAcc.data[i1 * 3], normAcc.data[i1 * 3 + 1], normAcc.data[i1 * 3 + 2], c1, spec, 0.35);
          mb.pushVertex(p2[0], p2[1], p2[2], normAcc.data[i2 * 3], normAcc.data[i2 * 3 + 1], normAcc.data[i2 * 3 + 2], c2, spec, 0.35);
        } else {
          mb.addTri(p0, p1, p2, getCol(i0), spec, 0.35);
        }
      }
    }
    const isTurret = entry.name.includes('turret');
    const isBarrel = entry.name.includes('barrel') || entry.name.includes('gun');
    const isRotor = entry.name.includes('rotor');
    rigNodes.push(
      new RigNode3D(ei === 0 ? 'hull' : entry.name, mb, {
        parent: ei === 0 ? null : 'hull',
        animRole: isTurret ? 'turret' : isBarrel ? 'barrel' : isRotor ? 'rotor' : 'static',
        sectorIdx: isTurret ? 2 : -1
      })
    );
  }

  return new UnitRig3D(typeId, rigNodes, {
    boundsRadius: targetMaxSpan * 0.72,
    camDist: 3.9,
    camHeight: 1.45
  });
}

/**
 * Fetch and parse a local .glb file from assets/models/ (never touches external URLs).
 */
export async function loadLocalGlbUnitRig(typeId, url = `assets/models/${typeId}.glb`) {
  if (typeof fetch !== 'function') return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    return parseGlbToUnitRig3D(buf, typeId);
  } catch {
    return null;
  }
}

/**
 * Read local assets/models/manifest.json once and load any declared local .glb unit overrides
 * silently with ZERO 404 console errors when no external .glb files are installed!
 */
export async function loadGlbManifestOverrides(onUnitLoaded) {
  if (typeof fetch !== 'function' || typeof window === 'undefined') return;
  try {
    const res = await fetch('assets/models/manifest.json');
    if (!res.ok) return;
    const data = await res.json();
    const list = Array.isArray(data?.models) ? data.models : [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const typeId = typeof entry === 'string' ? entry : entry?.typeId;
      const file = typeof entry === 'string' ? `assets/models/${entry}.glb` : (entry?.file || `assets/models/${typeId}.glb`);
      if (!typeId) continue;
      const rig = await loadLocalGlbUnitRig(typeId, file);
      if (rig && typeof onUnitLoaded === 'function') {
        onUnitLoaded(typeId, rig);
      }
    }
  } catch {
    // Silent fallback to procedural 3D unit rigs
  }
}
