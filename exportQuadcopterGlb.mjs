import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { buildAssembledQuadcopterScene } from '../src/three/quadcopterPrototype.js';

// Minimal FileReader polyfill for Three.js GLTFExporter / GLTFLoader in Node.js
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class NodeFileReader {
    async readAsArrayBuffer(blob) {
      try {
        this.result = await blob.arrayBuffer();
        if (typeof this.onloadend === 'function') this.onloadend({ target: this });
        if (typeof this.onload === 'function') this.onload({ target: this });
      } catch (err) {
        this.error = err;
        if (typeof this.onerror === 'function') this.onerror(err);
      }
    }

    async readAsDataURL(blob) {
      try {
        const buf = Buffer.from(await blob.arrayBuffer());
        const mime = blob.type || 'application/octet-stream';
        this.result = `data:${mime};base64,${buf.toString('base64')}`;
        if (typeof this.onloadend === 'function') this.onloadend({ target: this });
        if (typeof this.onload === 'function') this.onload({ target: this });
      } catch (err) {
        this.error = err;
        if (typeof this.onerror === 'function') this.onerror(err);
      }
    }
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const outDir = path.join(projectRoot, 'public', 'models');
const outPath = path.join(outDir, 'aerovision-quadcopter.glb');

async function exportAndVerify() {
  const { root, geometries, materials, finalBox } = buildAssembledQuadcopterScene(0.12);

  const exportSize = new THREE.Vector3();
  const exportCenter = new THREE.Vector3();
  finalBox.getSize(exportSize);
  finalBox.getCenter(exportCenter);

  const exporter = new GLTFExporter();
  const glbBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      root,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(Buffer.from(result));
        } else {
          reject(new Error('Expected binary ArrayBuffer from GLTFExporter'));
        }
      },
      (err) => reject(err),
      { binary: true, onlyVisible: true }
    );
  });

  await mkdir(outDir, { recursive: true });
  await writeFile(outPath, glbBuffer);

  // Clean up source build resources
  Object.values(geometries).forEach((g) => g.dispose());
  Object.values(materials).forEach((m) => m.dispose());

  // Reload the written GLB via GLTFLoader to verify binary integrity, hierarchy & dimensions
  const fileBytes = await readFile(outPath);
  const fileStats = await stat(outPath);
  const arrayBuffer = fileBytes.buffer.slice(
    fileBytes.byteOffset,
    fileBytes.byteOffset + fileBytes.byteLength
  );

  const loader = new GLTFLoader();
  const gltf = await new Promise((resolve, reject) => {
    loader.parse(arrayBuffer, '', resolve, reject);
  });

  gltf.scene.updateMatrixWorld(true);
  const loadedBox = new THREE.Box3().setFromObject(gltf.scene);
  const loadedSize = new THREE.Vector3();
  const loadedCenter = new THREE.Vector3();
  loadedBox.getSize(loadedSize);
  loadedBox.getCenter(loadedCenter);

  const expectedGroups = ['frame', 'esc', 'fc', 'battery', 'camera', 'motors', 'propellers'];
  const foundGroups = {};
  let meshCount = 0;
  const materialNames = new Set();

  gltf.scene.traverse((obj) => {
    if (expectedGroups.includes(obj.name)) {
      foundGroups[obj.name] = true;
    }
    if (obj.isMesh) {
      meshCount += 1;
      if (obj.material?.name) materialNames.add(obj.material.name);
    }
  });

  const missingGroups = expectedGroups.filter((name) => !foundGroups[name]);

  console.log('=== AeroVision GLB Export & Verification ===');
  console.log(`Output Path : ${outPath}`);
  console.log(`File Size   : ${fileStats.size} bytes (${(fileStats.size / 1024).toFixed(2)} KB)`);
  console.log(`Mesh Count  : ${meshCount}`);
  console.log(`Materials   : ${Array.from(materialNames).join(', ')}`);
  console.log(`Missing Grp : ${missingGroups.length ? missingGroups.join(', ') : 'none'}`);
  console.log(
    `Size (m)    : W=${loadedSize.x.toFixed(4)} m, H=${loadedSize.y.toFixed(4)} m, D=${loadedSize.z.toFixed(4)} m`
  );
  console.log(
    `Center (m)  : X=${loadedCenter.x.toFixed(5)} m, Y=${loadedCenter.y.toFixed(5)} m, Z=${loadedCenter.z.toFixed(5)} m`
  );
  console.log(
    `Base Min Y  : ${loadedBox.min.y.toFixed(6)} m (Max Y: ${loadedBox.max.y.toFixed(4)} m)`
  );

  if (missingGroups.length > 0) {
    throw new Error(`Missing expected component groups in GLB: ${missingGroups.join(', ')}`);
  }
}

exportAndVerify().catch((err) => {
  console.error('GLB Export/Verification failed:', err);
  process.exit(1);
});
