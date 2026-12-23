import * as THREE from 'three';
import type { MeasurementItem, Vec3 } from '../types/cad';

/**
 * Renders 3D distance measurement lines and endpoint markers in the Three.js scene.
 */
export class MeasureOverlay {
  public readonly group: THREE.Group;
  private readonly lineMat: THREE.LineBasicMaterial;
  private readonly pointMat: THREE.MeshBasicMaterial;
  private readonly pendingMat: THREE.MeshBasicMaterial;
  private readonly sphereGeo: THREE.SphereGeometry;
  private pendingMarker: THREE.Mesh | null = null;
  private radius = 1.0;

  constructor(scene: THREE.Scene) {
    this.group = new THREE.Group();
    this.group.name = 'measure_overlay_group';
    this.group.renderOrder = 20;
    scene.add(this.group);

    this.lineMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#2563eb'),
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });

    this.pointMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ef4444'),
      depthTest: false,
    });

    this.pendingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#f59e0b'),
      depthTest: false,
    });

    this.sphereGeo = new THREE.SphereGeometry(1, 14, 14);
  }

  public setSceneScale(sceneRadius: number): void {
    this.radius = Math.min(Math.max(sceneRadius * 0.0042, 0.14), 1.1);
    for (const child of this.group.children) {
      if (child instanceof THREE.Mesh) {
        child.scale.setScalar(this.radius);
      }
    }
    if (this.pendingMarker) {
      this.pendingMarker.scale.setScalar(this.radius);
    }
  }

  public setPendingPoint(pt: Vec3 | null): void {
    if (this.pendingMarker) {
      this.group.remove(this.pendingMarker);
      this.pendingMarker = null;
    }
    if (!pt) return;
    const m = new THREE.Mesh(this.sphereGeo, this.pendingMat);
    m.position.set(pt[0], pt[1], pt[2]);
    m.scale.setScalar(this.radius);
    m.renderOrder = 25;
    this.pendingMarker = m;
    this.group.add(m);
  }

  public syncMeasurements(items: MeasurementItem[]): void {
    // Clear existing except pendingMarker
    const toRemove: THREE.Object3D[] = [];
    for (const child of this.group.children) {
      if (child !== this.pendingMarker) toRemove.push(child);
    }
    for (const obj of toRemove) {
      this.group.remove(obj);
      if (obj instanceof THREE.Line) {
        obj.geometry.dispose();
      }
    }

    for (const item of items) {
      const p1 = new THREE.Vector3(item.p1[0], item.p1[1], item.p1[2]);
      const p2 = new THREE.Vector3(item.p2[0], item.p2[1], item.p2[2]);

      const geo = new THREE.BufferGeometry().setFromPoints([p1, p2]);
      const line = new THREE.Line(geo, this.lineMat);
      line.renderOrder = 22;
      this.group.add(line);

      const s1 = new THREE.Mesh(this.sphereGeo, this.pointMat);
      s1.position.copy(p1);
      s1.scale.setScalar(this.radius);
      s1.renderOrder = 23;
      this.group.add(s1);

      const s2 = new THREE.Mesh(this.sphereGeo, this.pointMat);
      s2.position.copy(p2);
      s2.scale.setScalar(this.radius);
      s2.renderOrder = 23;
      this.group.add(s2);
    }
  }

  public dispose(): void {
    for (const child of this.group.children) {
      if (child instanceof THREE.Line) {
        child.geometry.dispose();
      }
    }
    this.lineMat.dispose();
    this.pointMat.dispose();
    this.pendingMat.dispose();
    this.sphereGeo.dispose();
    this.group.parent?.remove(this.group);
  }
}
