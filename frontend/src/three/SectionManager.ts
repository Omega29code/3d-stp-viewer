import * as THREE from 'three';
import type { SectionState, Vec3 } from '../types/cad';

export interface PartClipSource {
  partId: string;
  mesh: THREE.Mesh;
  worldMatrix: () => THREE.Matrix4;
  visible: boolean;
}

/**
 * Manages GPU clipping planes, two-pass stencil cap solid fill,
 * and real-time triangle-plane intersection contour highlight (#FF4500).
 */
export class SectionManager {
  public readonly plane: THREE.Plane;
  private readonly scene: THREE.Scene;
  private readonly capGroup: THREE.Group;
  private readonly stencilGroup: THREE.Group;
  private readonly contourLine: THREE.LineSegments;
  private readonly capMesh: THREE.Mesh;
  private readonly planeHelper: THREE.Mesh;
  private readonly contourGeo: THREE.BufferGeometry;
  private readonly stencilBackMat: THREE.MeshBasicMaterial;
  private readonly stencilFrontMat: THREE.MeshBasicMaterial;
  private stencilMeshes: Map<string, { back: THREE.Mesh; front: THREE.Mesh; source: PartClipSource }> = new Map();
  private enabled = false;
  private showCap = true;
  private showContour = true;
  private sceneRadius = 200;

  // Scratch vectors to avoid per-triangle GC churn
  private readonly _v0 = new THREE.Vector3();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _iA = new THREE.Vector3();
  private readonly _iB = new THREE.Vector3();
  private readonly _normal = new THREE.Vector3(0, 0, 1);
  private readonly _origin = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _up = new THREE.Vector3(0, 0, 1);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);

    this.stencilGroup = new THREE.Group();
    this.stencilGroup.name = 'section_stencil_group';
    this.stencilGroup.visible = false;
    this.scene.add(this.stencilGroup);

    this.capGroup = new THREE.Group();
    this.capGroup.name = 'section_cap_group';
    this.capGroup.visible = false;
    this.scene.add(this.capGroup);

    this.stencilBackMat = new THREE.MeshBasicMaterial({
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      side: THREE.BackSide,
      clippingPlanes: [this.plane],
      stencilFail: THREE.IncrementWrapStencilOp,
      stencilZFail: THREE.IncrementWrapStencilOp,
      stencilZPass: THREE.IncrementWrapStencilOp,
    });

    this.stencilFrontMat = new THREE.MeshBasicMaterial({
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      side: THREE.FrontSide,
      clippingPlanes: [this.plane],
      stencilFail: THREE.DecrementWrapStencilOp,
      stencilZFail: THREE.DecrementWrapStencilOp,
      stencilZPass: THREE.DecrementWrapStencilOp,
    });

    const capMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#c8d4e3'),
      roughness: 0.65,
      metalness: 0.15,
      side: THREE.DoubleSide,
      stencilWrite: true,
      stencilRef: 0,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ReplaceStencilOp,
      stencilZFail: THREE.ReplaceStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
    });

    const capGeo = new THREE.PlaneGeometry(1, 1);
    this.capMesh = new THREE.Mesh(capGeo, capMat);
    this.capMesh.renderOrder = 2;
    this.capMesh.onAfterRender = (renderer) => {
      renderer.clearStencil();
    };
    this.capGroup.add(this.capMesh);

    // Subtle translucent plane guide outline when section is active
    const helperGeo = new THREE.PlaneGeometry(1, 1);
    const helperMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#2563eb'),
      transparent: true,
      opacity: 0.04,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.planeHelper = new THREE.Mesh(helperGeo, helperMat);
    this.planeHelper.renderOrder = 1;
    this.capGroup.add(this.planeHelper);

    const edges = new THREE.EdgesGeometry(helperGeo);
    const borderMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#2563eb'),
      transparent: true,
      opacity: 0.35,
    });
    this.planeHelper.add(new THREE.LineSegments(edges, borderMat));

    this.contourGeo = new THREE.BufferGeometry();
    const contourMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#FF4500'),
      depthTest: true,
      transparent: false,
      linewidth: 2,
    });
    this.contourLine = new THREE.LineSegments(this.contourGeo, contourMat);
    this.contourLine.name = 'section_contour';
    this.contourLine.renderOrder = 10;
    this.contourLine.frustumCulled = false;
    this.contourLine.visible = false;
    this.scene.add(this.contourLine);
  }

  public setSceneScale(radius: number): void {
    this.sceneRadius = Math.max(radius, 10);
    const s = this.sceneRadius * 3.5;
    this.capMesh.scale.set(s, s, 1);
    this.planeHelper.scale.set(this.sceneRadius * 2.4, this.sceneRadius * 2.4, 1);
  }

  public clearSources(): void {
    for (const entry of this.stencilMeshes.values()) {
      this.stencilGroup.remove(entry.back);
      this.stencilGroup.remove(entry.front);
    }
    this.stencilMeshes.clear();
    this.contourGeo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  }

  public registerSources(sources: PartClipSource[]): void {
    this.clearSources();
    for (const src of sources) {
      const geo = src.mesh.geometry;
      const back = new THREE.Mesh(geo, this.stencilBackMat);
      back.matrixAutoUpdate = false;
      back.renderOrder = 1;
      back.frustumCulled = false;

      const front = new THREE.Mesh(geo, this.stencilFrontMat);
      front.matrixAutoUpdate = false;
      front.renderOrder = 1;
      front.frustumCulled = false;

      this.stencilGroup.add(back);
      this.stencilGroup.add(front);
      this.stencilMeshes.set(src.partId, { back, front, source: src });
    }
  }

  public getActiveClippingPlanes(): THREE.Plane[] {
    return this.enabled ? [this.plane] : [];
  }

  public update(state: SectionState, assemblyCenter: Vec3, sources: PartClipSource[]): void {
    this.enabled = state.enabled;
    this.showCap = state.showCap;
    this.showContour = state.showContour;

    if (!state.enabled) {
      this.stencilGroup.visible = false;
      this.capGroup.visible = false;
      this.contourLine.visible = false;
      return;
    }

    const n = this._normal;
    if (state.planeType === 'XY') {
      n.set(0, 0, -1);
      this._origin.set(assemblyCenter[0], assemblyCenter[1], state.position);
    } else if (state.planeType === 'YZ') {
      n.set(-1, 0, 0);
      this._origin.set(state.position, assemblyCenter[1], assemblyCenter[2]);
    } else if (state.planeType === 'ZX') {
      n.set(0, -1, 0);
      this._origin.set(assemblyCenter[0], state.position, assemblyCenter[2]);
    } else if (state.planeType === 'face' && state.customNormal && state.customOrigin) {
      n.set(state.customNormal[0], state.customNormal[1], state.customNormal[2]).normalize();
      this._origin
        .set(state.customOrigin[0], state.customOrigin[1], state.customOrigin[2])
        .addScaledVector(n, -state.position);
      n.negate();
    } else {
      n.set(0, 0, -1);
      this._origin.set(assemblyCenter[0], assemblyCenter[1], state.position);
    }

    if (state.flipped) {
      n.negate();
    }

    this.plane.setFromNormalAndCoplanarPoint(n, this._origin);

    // Position cap & helper plane
    this._quat.setFromUnitVectors(this._up, n);
    this.capMesh.position.copy(this._origin);
    this.capMesh.quaternion.copy(this._quat);
    this.planeHelper.position.copy(this._origin);
    this.planeHelper.quaternion.copy(this._quat);

    this.capMesh.visible = this.showCap;
    this.stencilGroup.visible = this.showCap;
    this.capGroup.visible = true;

    this.syncStencilMatrices(sources);

    if (this.showContour) {
      this.rebuildContours(sources);
      this.contourLine.visible = true;
    } else {
      this.contourLine.visible = false;
    }
  }

  public syncStencilMatrices(sources: PartClipSource[]): void {
    if (!this.enabled) return;
    for (const src of sources) {
      const entry = this.stencilMeshes.get(src.partId);
      if (!entry) continue;
      entry.source = src;
      const mat = src.worldMatrix();
      entry.back.matrix.copy(mat);
      entry.front.matrix.copy(mat);
      entry.back.visible = src.visible && this.showCap;
      entry.front.visible = src.visible && this.showCap;
    }
  }

  public rebuildContours(sources: PartClipSource[]): void {
    if (!this.enabled || !this.showContour) {
      this.contourLine.visible = false;
      return;
    }

    const segments: number[] = [];
    const plane = this.plane;
    const pN = plane.normal;
    const pC = plane.constant;
    const eps = 1e-6;

    for (const src of sources) {
      if (!src.visible) continue;
      const geo = src.mesh.geometry;
      const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (!posAttr) continue;
      const idxAttr = geo.getIndex();
      const wm = src.worldMatrix();

      const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);

      for (let t = 0; t < triCount; t++) {
        const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
        const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

        this._v0.fromBufferAttribute(posAttr, i0).applyMatrix4(wm);
        this._v1.fromBufferAttribute(posAttr, i1).applyMatrix4(wm);
        this._v2.fromBufferAttribute(posAttr, i2).applyMatrix4(wm);

        const d0 = pN.dot(this._v0) + pC;
        const d1 = pN.dot(this._v1) + pC;
        const d2 = pN.dot(this._v2) + pC;

        const above0 = d0 > eps;
        const above1 = d1 > eps;
        const above2 = d2 > eps;
        const below0 = d0 < -eps;
        const below1 = d1 < -eps;
        const below2 = d2 < -eps;

        if ((above0 && above1 && above2) || (below0 && below1 && below2)) {
          continue;
        }

        let found = 0;
        const checkEdge = (a: THREE.Vector3, da: number, b: THREE.Vector3, db: number) => {
          if (Math.abs(da) <= eps && Math.abs(db) <= eps) {
            return;
          }
          if ((da > eps && db < -eps) || (da < -eps && db > eps)) {
            const alpha = da / (da - db);
            const target = found === 0 ? this._iA : this._iB;
            target.lerpVectors(a, b, alpha);
            found++;
          } else if (Math.abs(da) <= eps && found < 2) {
            const target = found === 0 ? this._iA : this._iB;
            target.copy(a);
            found++;
          }
        };

        checkEdge(this._v0, d0, this._v1, d1);
        if (found < 2) checkEdge(this._v1, d1, this._v2, d2);
        if (found < 2) checkEdge(this._v2, d2, this._v0, d0);

        if (found === 2) {
          // Slight nudge along plane normal to avoid z-fighting with cap/geometry
          const nudge = 0.02;
          segments.push(
            this._iA.x + pN.x * nudge,
            this._iA.y + pN.y * nudge,
            this._iA.z + pN.z * nudge,
            this._iB.x + pN.x * nudge,
            this._iB.y + pN.y * nudge,
            this._iB.z + pN.z * nudge
          );
        }
      }
    }

    this.contourGeo.setAttribute('position', new THREE.Float32BufferAttribute(segments, 3));
    this.contourGeo.computeBoundingSphere();
    this.contourLine.visible = segments.length > 0;
  }

  public dispose(): void {
    this.clearSources();
    this.stencilBackMat.dispose();
    this.stencilFrontMat.dispose();
    this.capMesh.geometry.dispose();
    (this.capMesh.material as THREE.Material).dispose();
    this.planeHelper.geometry.dispose();
    (this.planeHelper.material as THREE.Material).dispose();
    this.contourGeo.dispose();
    (this.contourLine.material as THREE.Material).dispose();
    this.scene.remove(this.stencilGroup);
    this.scene.remove(this.capGroup);
    this.scene.remove(this.contourLine);
  }
}
