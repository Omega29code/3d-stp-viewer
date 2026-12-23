import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { b64ToFloat32, b64ToInt32, b64ToUint32, triggerBlobDownload } from '../api/cadApi';
import type {
  DisplayMode,
  GizmoMode,
  MarkupItem,
  MeasurementItem,
  ModelLoadResponse,
  MouseMode,
  PartData,
  PartTransform,
  PartVisualState,
  SectionState,
  SelectedFace,
  ToolMode,
  Vec3,
  ViewPreset,
} from '../types/cad';
import { MeasureOverlay } from './MeasureOverlay';
import { SectionManager, type PartClipSource } from './SectionManager';

interface PartEntry {
  data: PartData;
  pivotGroup: THREE.Group;
  contentGroup: THREE.Group;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  edges: THREE.LineSegments | null;
  edgeMaterial: THREE.LineBasicMaterial;
  faceIds: Int32Array;
  pivot: THREE.Vector3;
  explodeDir: THREE.Vector3;
  baseColor: THREE.Color;
}

export interface EngineCallbacks {
  onPick: (
    partId: string | null,
    ctrlKey: boolean,
    face: SelectedFace | null,
    worldPoint: Vec3 | null,
    worldNormal: Vec3 | null
  ) => void;
  onContextMenu: (clientX: number, clientY: number, partId: string | null) => void;
  onTransformChange: (partId: string, transform: PartTransform) => void;
  onCameraUpdate: (cameraQuat: [number, number, number, number]) => void;
}

const HIGHLIGHT_EMISSIVE = new THREE.Color('#2563eb');
const DEFAULT_EDGE_COLOR = new THREE.Color('#1f2937');
const SELECTED_EDGE_COLOR = new THREE.Color('#2563eb');
const WIRE_EDGE_COLOR = new THREE.Color('#0f172a');

export class CadViewportEngine {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly orbit: OrbitControls;
  private readonly transformControls: TransformControls;
  private readonly sectionManager: SectionManager;
  private readonly measureOverlay: MeasureOverlay;
  private readonly modelRoot: THREE.Group;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly callbacks: EngineCallbacks;

  private partsMap = new Map<string, PartEntry>();
  private pickableMeshes: THREE.Mesh[] = [];
  private highlightedFaceMeshes: THREE.Mesh[] = [];
  private assemblyCenter: Vec3 = [0, 0, 0];
  private assemblySize: Vec3 = [100, 100, 100];
  private assemblyRadius = 100;

  private displayMode: DisplayMode = 'shaded_edges';
  private mouseMode: MouseMode = 'select';
  private toolMode: ToolMode = 'none';
  private explodeFactor = 0;
  private sectionState: SectionState | null = null;
  private gizmoEnabled = false;
  private gizmoMode: GizmoMode = 'translate';
  private gizmoTargetPartId: string | null = null;
  private visualStates: Record<string, PartVisualState> = {};
  private selectedPartIds = new Set<string>();
  private isDraggingGizmo = false;
  private pointerDownPos = { x: 0, y: 0 };
  private animFrameId = 0;
  private resizeObserver: ResizeObserver;
  private disposed = false;

  private lastQuatKey = '';

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      stencil: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.localClippingEnabled = true;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(220, -220, 180);

    // Classic CAD studio lighting
    const hemi = new THREE.HemisphereLight(0xf8fbff, 0x7b8ea8, 1.15);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    keyLight.position.set(240, -180, 320);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdce8f8, 0.65);
    fillLight.position.set(-220, 200, 140);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffffff, 0.45);
    rimLight.position.set(0, 240, -180);
    this.scene.add(rimLight);

    this.modelRoot = new THREE.Group();
    this.modelRoot.name = 'cad_model_root';
    this.scene.add(this.modelRoot);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.screenSpacePanning = true;
    this.orbit.addEventListener('change', () => this.emitCameraUpdate());

    this.transformControls = new TransformControls(this.camera, this.renderer.domElement);
    this.transformControls.setSpace('world');
    this.transformControls.size = 0.85;
    this.scene.add(this.transformControls.getHelper());

    this.transformControls.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean(event.value);
      this.isDraggingGizmo = dragging;
      this.orbit.enabled = !dragging;
      if (!dragging && this.gizmoTargetPartId && this.sectionState?.enabled) {
        this.updateSectionNow();
      }
    });

    this.transformControls.addEventListener('objectChange', () => {
      if (!this.gizmoTargetPartId) return;
      const entry = this.partsMap.get(this.gizmoTargetPartId);
      if (!entry) return;
      const exp = this.getExplodeOffset(entry);
      const t: PartTransform = {
        dx: Number((entry.pivotGroup.position.x - entry.pivot.x - exp.x).toFixed(3)),
        dy: Number((entry.pivotGroup.position.y - entry.pivot.y - exp.y).toFixed(3)),
        dz: Number((entry.pivotGroup.position.z - entry.pivot.z - exp.z).toFixed(3)),
        rx: Number(THREE.MathUtils.radToDeg(entry.pivotGroup.rotation.x).toFixed(2)),
        ry: Number(THREE.MathUtils.radToDeg(entry.pivotGroup.rotation.y).toFixed(2)),
        rz: Number(THREE.MathUtils.radToDeg(entry.pivotGroup.rotation.z).toFixed(2)),
      };
      this.callbacks.onTransformChange(this.gizmoTargetPartId, t);
      if (this.sectionState?.enabled) {
        entry.pivotGroup.updateMatrixWorld(true);
        this.sectionManager.syncStencilMatrices(this.getClipSources());
      }
    });

    this.sectionManager = new SectionManager(this.scene);
    this.measureOverlay = new MeasureOverlay(this.scene);

    // Pointer listeners
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('contextmenu', this.handleContextMenu);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.animate();
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.emitCameraUpdate(true);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.animFrameId = requestAnimationFrame(this.animate);
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);
    this.emitCameraUpdate();
  };

  private emitCameraUpdate(force = false): void {
    const q = this.camera.quaternion;
    const key = `${q.x.toFixed(4)},${q.y.toFixed(4)},${q.z.toFixed(4)},${q.w.toFixed(4)},${this.camera.position.x.toFixed(2)},${this.camera.position.y.toFixed(2)},${this.camera.position.z.toFixed(2)}`;
    if (!force && key === this.lastQuatKey) return;
    this.lastQuatKey = key;
    this.callbacks.onCameraUpdate([q.x, q.y, q.z, q.w]);
  }

  private clearHighlightedFaces(): void {
    for (const m of this.highlightedFaceMeshes) {
      m.parent?.remove(m);
      m.geometry.dispose();
      if (m.material instanceof THREE.Material) {
        m.material.dispose();
      }
    }
    this.highlightedFaceMeshes = [];
  }

  public setHighlightedFaces(faces: Array<{ part_id: string; face_id: number; color?: string }>): void {
    this.clearHighlightedFaces();
    if (!faces.length) return;
    const clipPlanes = this.sectionManager.getActiveClippingPlanes();

    for (const f of faces) {
      const entry = this.partsMap.get(f.part_id);
      if (!entry) continue;
      const posAttr = entry.mesh.geometry.getAttribute('position');
      if (!posAttr) continue;
      const indexAttr = entry.mesh.geometry.getIndex();
      const triPositions: number[] = [];

      for (let t = 0; t < entry.faceIds.length; t++) {
        if (entry.faceIds[t] !== f.face_id) continue;
        const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
        const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
        if (i0 >= posAttr.count || i1 >= posAttr.count || i2 >= posAttr.count) continue;
        triPositions.push(
          posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0),
          posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1),
          posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2)
        );
      }

      if (triPositions.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(triPositions, 3));
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(f.color || '#f59e0b'),
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        clippingPlanes: clipPlanes,
      });
      const highlightMesh = new THREE.Mesh(geo, mat);
      highlightMesh.name = `face_highlight_${f.part_id}_${f.face_id}`;
      highlightMesh.renderOrder = 15;
      highlightMesh.raycast = () => {};
      entry.contentGroup.add(highlightMesh);
      this.highlightedFaceMeshes.push(highlightMesh);
    }
  }

  public clearModel(): void {
    this.clearHighlightedFaces();
    this.transformControls.detach();
    this.sectionManager.clearSources();
    for (const entry of this.partsMap.values()) {
      entry.mesh.geometry.dispose();
      entry.material.dispose();
      if (entry.edges) {
        entry.edges.geometry.dispose();
        entry.edgeMaterial.dispose();
      }
      this.modelRoot.remove(entry.pivotGroup);
    }
    this.partsMap.clear();
    this.pickableMeshes = [];
  }

  public loadModel(model: ModelLoadResponse): void {
    this.clearHighlightedFaces();
    this.clearModel();

    this.assemblyCenter = [...model.assembly_bbox.center] as Vec3;
    this.assemblySize = [...model.assembly_bbox.size] as Vec3;
    const maxDim = Math.max(this.assemblySize[0], this.assemblySize[1], this.assemblySize[2], 10);
    this.assemblyRadius = Math.hypot(this.assemblySize[0], this.assemblySize[1], this.assemblySize[2]) * 0.5 || 50;

    this.camera.near = Math.max(maxDim * 0.001, 0.05);
    this.camera.far = Math.max(maxDim * 80, 5000);
    this.camera.updateProjectionMatrix();

    this.sectionManager.setSceneScale(this.assemblyRadius);
    this.measureOverlay.setSceneScale(this.assemblyRadius);

    const aCenter = new THREE.Vector3(this.assemblyCenter[0], this.assemblyCenter[1], this.assemblyCenter[2]);

    for (const p of model.parts) {
      const positions = b64ToFloat32(p.positions_b64);
      const normals = b64ToFloat32(p.normals_b64);
      const indices = b64ToUint32(p.indices_b64);
      const faceIds = b64ToInt32(p.face_ids_b64);
      const edgePositions = b64ToFloat32(p.edge_positions_b64);

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      if (normals.length === positions.length) {
        geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      } else {
        geo.computeVertexNormals();
      }
      if (indices.length > 0) {
        geo.setIndex(new THREE.BufferAttribute(indices, 1));
      }
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const baseColor = new THREE.Color(p.color || '#94a3b8');
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor.clone(),
        roughness: 0.48,
        metalness: 0.18,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
        clippingPlanes: this.sectionManager.getActiveClippingPlanes(),
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.partId = p.part_id;
      mesh.name = `part_mesh_${p.part_id}`;

      const edgeMat = new THREE.LineBasicMaterial({
        color: DEFAULT_EDGE_COLOR.clone(),
        clippingPlanes: this.sectionManager.getActiveClippingPlanes(),
      });

      let edges: THREE.LineSegments | null = null;
      if (edgePositions.length > 0) {
        const edgeGeo = new THREE.BufferGeometry();
        edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
        edges = new THREE.LineSegments(edgeGeo, edgeMat);
        edges.name = `part_edges_${p.part_id}`;
      }

      const pivot = new THREE.Vector3(p.bbox.center[0], p.bbox.center[1], p.bbox.center[2]);
      const pivotGroup = new THREE.Group();
      pivotGroup.name = `part_pivot_${p.part_id}`;
      pivotGroup.position.copy(pivot);
      pivotGroup.rotation.order = 'XYZ';

      const contentGroup = new THREE.Group();
      contentGroup.position.set(-pivot.x, -pivot.y, -pivot.z);
      contentGroup.add(mesh);
      if (edges) contentGroup.add(edges);
      pivotGroup.add(contentGroup);
      this.modelRoot.add(pivotGroup);

      const dir = new THREE.Vector3().subVectors(pivot, aCenter);
      if (dir.lengthSq() < 1e-4) {
        dir.set(0, 0, 1);
      } else {
        dir.normalize();
      }
      // Scale explode distance relative to assembly radius
      const explodeVec = new THREE.Vector3().subVectors(pivot, aCenter);
      if (explodeVec.length() < maxDim * 0.05) {
        explodeVec.copy(dir).multiplyScalar(maxDim * 0.2);
      }

      this.partsMap.set(p.part_id, {
        data: p,
        pivotGroup,
        contentGroup,
        mesh,
        material: mat,
        edges,
        edgeMaterial: edgeMat,
        faceIds,
        pivot,
        explodeDir: explodeVec,
        baseColor,
      });
      this.pickableMeshes.push(mesh);
    }

    this.sectionManager.registerSources(this.getClipSources());
    this.setViewPreset('iso');
    this.emitCameraUpdate(true);
  }

  private getExplodeOffset(entry: PartEntry): THREE.Vector3 {
    if (this.explodeFactor <= 0) return new THREE.Vector3(0, 0, 0);
    return entry.explodeDir.clone().multiplyScalar(this.explodeFactor * 1.4);
  }

  private getClipSources(): PartClipSource[] {
    const out: PartClipSource[] = [];
    for (const entry of this.partsMap.values()) {
      out.push({
        partId: entry.data.part_id,
        mesh: entry.mesh,
        visible: entry.pivotGroup.visible,
        worldMatrix: () => entry.mesh.matrixWorld,
      });
    }
    return out;
  }

  public applyVisualStates(
    states: Record<string, PartVisualState>,
    selectedIds: string[]
  ): void {
    this.visualStates = states;
    this.selectedPartIds = new Set(selectedIds);
    const clipPlanes = this.sectionManager.getActiveClippingPlanes();

    for (const [partId, entry] of this.partsMap.entries()) {
      const st = states[partId];
      const isSelected = this.selectedPartIds.has(partId);
      const visible = st ? st.visible : true;
      entry.pivotGroup.visible = visible;

      // Update transform unless currently dragged by gizmo
      if (!(this.isDraggingGizmo && this.gizmoTargetPartId === partId)) {
        const t = st?.transform;
        const exp = this.getExplodeOffset(entry);
        entry.pivotGroup.position.set(
          entry.pivot.x + (t?.dx ?? 0) + exp.x,
          entry.pivot.y + (t?.dy ?? 0) + exp.y,
          entry.pivot.z + (t?.dz ?? 0) + exp.z
        );
        entry.pivotGroup.rotation.set(
          THREE.MathUtils.degToRad(t?.rx ?? 0),
          THREE.MathUtils.degToRad(t?.ry ?? 0),
          THREE.MathUtils.degToRad(t?.rz ?? 0),
          'XYZ'
        );
      }

      // Color & Transparency & DisplayMode
      const colHex = st?.color || entry.data.color || '#94a3b8';
      entry.material.color.set(colHex);
      entry.material.clippingPlanes = clipPlanes;
      entry.edgeMaterial.clippingPlanes = clipPlanes;

      const userOpacity = 1 - Math.min(Math.max(st?.transparency ?? 0, 0), 90) / 100;

      if (this.displayMode === 'wireframe') {
        entry.mesh.visible = false;
        if (entry.edges) {
          entry.edges.visible = true;
          entry.edgeMaterial.color.copy(isSelected ? SELECTED_EDGE_COLOR : WIRE_EDGE_COLOR);
        }
      } else if (this.displayMode === 'shaded') {
        entry.mesh.visible = true;
        entry.material.transparent = userOpacity < 0.999;
        entry.material.opacity = userOpacity;
        entry.material.depthWrite = userOpacity > 0.85;
        if (entry.edges) entry.edges.visible = false;
      } else if (this.displayMode === 'translucent') {
        entry.mesh.visible = true;
        const op = Math.min(userOpacity, 0.35);
        entry.material.transparent = true;
        entry.material.opacity = op;
        entry.material.depthWrite = false;
        if (entry.edges) {
          entry.edges.visible = true;
          entry.edgeMaterial.color.copy(isSelected ? SELECTED_EDGE_COLOR : DEFAULT_EDGE_COLOR);
        }
      } else {
        // shaded_edges
        entry.mesh.visible = true;
        entry.material.transparent = userOpacity < 0.999;
        entry.material.opacity = userOpacity;
        entry.material.depthWrite = userOpacity > 0.85;
        if (entry.edges) {
          entry.edges.visible = true;
          entry.edgeMaterial.color.copy(isSelected ? SELECTED_EDGE_COLOR : DEFAULT_EDGE_COLOR);
        }
      }

      if (isSelected) {
        entry.material.emissive.copy(HIGHLIGHT_EMISSIVE);
        entry.material.emissiveIntensity = 0.22;
      } else {
        entry.material.emissive.setHex(0x000000);
        entry.material.emissiveIntensity = 0;
      }

      entry.pivotGroup.updateMatrixWorld(true);
    }

    if (this.sectionState?.enabled) {
      this.updateSectionNow();
    }
  }

  public setDisplayMode(mode: DisplayMode): void {
    this.displayMode = mode;
    this.applyVisualStates(this.visualStates, Array.from(this.selectedPartIds));
  }

  public setMouseMode(mode: MouseMode): void {
    this.mouseMode = mode;
    const dom = this.renderer.domElement;
    if (mode === 'select') {
      this.orbit.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      dom.style.cursor = this.toolMode === 'none' ? 'default' : 'crosshair';
    } else if (mode === 'rotate') {
      this.orbit.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      };
      dom.style.cursor = 'grab';
    } else if (mode === 'pan') {
      this.orbit.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      dom.style.cursor = 'move';
    } else if (mode === 'zoom') {
      this.orbit.mouseButtons = {
        LEFT: THREE.MOUSE.DOLLY,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      dom.style.cursor = 'zoom-in';
    }
  }

  public setToolMode(mode: ToolMode): void {
    this.toolMode = mode;
    this.renderer.domElement.style.cursor = mode === 'none' ? 'default' : 'crosshair';
  }

  public setTransformGizmo(enabled: boolean, mode: GizmoMode, targetPartId: string | null): void {
    this.gizmoEnabled = enabled;
    this.gizmoMode = mode;
    this.gizmoTargetPartId = targetPartId;

    if (!enabled || !targetPartId) {
      this.transformControls.detach();
      return;
    }

    const entry = this.partsMap.get(targetPartId);
    if (!entry) {
      this.transformControls.detach();
      return;
    }

    this.transformControls.setMode(this.gizmoMode);
    this.transformControls.attach(entry.pivotGroup);
  }

  public setExplodeFactor(factor: number): void {
    this.explodeFactor = Math.max(0, Math.min(1, factor));
    this.applyVisualStates(this.visualStates, Array.from(this.selectedPartIds));
  }

  public setSection(state: SectionState): void {
    this.sectionState = { ...state };
    this.updateSectionNow();
    const clipPlanes = this.sectionManager.getActiveClippingPlanes();
    for (const entry of this.partsMap.values()) {
      entry.material.clippingPlanes = clipPlanes;
      entry.edgeMaterial.clippingPlanes = clipPlanes;
    }
    for (const m of this.highlightedFaceMeshes) {
      if (m.material instanceof THREE.Material) {
        m.material.clippingPlanes = clipPlanes;
      }
    }
  }

  private updateSectionNow(): void {
    if (!this.sectionState) return;
    this.sectionManager.update(this.sectionState, this.assemblyCenter, this.getClipSources());
  }

  public setViewPreset(preset: ViewPreset, customNormal?: Vec3, customCenter?: Vec3): void {
    const center = customCenter
      ? new THREE.Vector3(customCenter[0], customCenter[1], customCenter[2])
      : new THREE.Vector3(this.assemblyCenter[0], this.assemblyCenter[1], this.assemblyCenter[2]);

    const dist = Math.max(this.assemblyRadius * 2.8, 80);

    if (preset === 'fit') {
      const box = new THREE.Box3();
      for (const entry of this.partsMap.values()) {
        if (entry.pivotGroup.visible) {
          box.expandByObject(entry.pivotGroup);
        }
      }
      if (!box.isEmpty()) {
        const bCenter = box.getCenter(new THREE.Vector3());
        const bSize = box.getSize(new THREE.Vector3());
        const radius = bSize.length() * 0.5 || 50;
        const dir = new THREE.Vector3().subVectors(this.camera.position, this.orbit.target).normalize();
        if (dir.lengthSq() < 0.01) dir.set(1, -1, 0.8).normalize();
        this.orbit.target.copy(bCenter);
        this.camera.position.copy(bCenter).addScaledVector(dir, radius * 2.8);
        this.orbit.update();
        this.emitCameraUpdate(true);
      }
      return;
    }

    if (preset === 'iso') {
      const dir = new THREE.Vector3(1, -1, 0.78).normalize();
      this.camera.up.set(0, 0, 1);
      this.orbit.target.copy(center);
      this.camera.position.copy(center).addScaledVector(dir, dist);
    } else if (preset === 'top') {
      this.camera.up.set(0, 1, 0);
      this.orbit.target.copy(center);
      this.camera.position.set(center.x, center.y, center.z + dist);
    } else if (preset === 'bottom') {
      this.camera.up.set(0, 1, 0);
      this.orbit.target.copy(center);
      this.camera.position.set(center.x, center.y, center.z - dist);
    } else if (preset === 'front') {
      this.camera.up.set(0, 0, 1);
      this.orbit.target.copy(center);
      this.camera.position.set(center.x, center.y - dist, center.z);
    } else if (preset === 'back') {
      this.camera.up.set(0, 0, 1);
      this.orbit.target.copy(center);
      this.camera.position.set(center.x, center.y + dist, center.z);
    } else if (preset === 'right') {
      this.camera.up.set(0, 0, 1);
      this.orbit.target.copy(center);
      this.camera.position.set(center.x + dist, center.y, center.z);
    } else if (preset === 'left') {
      this.camera.up.set(0, 0, 1);
      this.orbit.target.copy(center);
      this.camera.position.set(center.x - dist, center.y, center.z);
    } else if (preset === 'normal_to_face' && customNormal) {
      const n = new THREE.Vector3(customNormal[0], customNormal[1], customNormal[2]).normalize();
      if (Math.abs(n.z) > 0.95) {
        this.camera.up.set(0, 1, 0);
      } else {
        this.camera.up.set(0, 0, 1);
      }
      this.orbit.target.copy(center);
      this.camera.position.copy(center).addScaledVector(n, dist * 0.85);
    }

    this.camera.lookAt(this.orbit.target);
    this.orbit.update();
    this.emitCameraUpdate(true);
  }

  public focusOnPoint(pt: Vec3): void {
    const target = new THREE.Vector3(pt[0], pt[1], pt[2]);
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.orbit.target).normalize();
    const dist = Math.max(this.assemblyRadius * 1.1, 40);
    this.orbit.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.orbit.update();
    this.emitCameraUpdate(true);
  }

  public syncMeasurements(items: MeasurementItem[], pendingPoint: Vec3 | null): void {
    this.measureOverlay.syncMeasurements(items);
    this.measureOverlay.setPendingPoint(pendingPoint);
  }

  public projectPoint(pt: Vec3): { x: number; y: number; visible: boolean } {
    const v = new THREE.Vector3(pt[0], pt[1], pt[2]).project(this.camera);
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    return {
      x: (v.x * 0.5 + 0.5) * width,
      y: (-v.y * 0.5 + 0.5) * height,
      visible: v.z >= -1 && v.z <= 1,
    };
  }

  private pickAtEvent(ev: MouseEvent | PointerEvent): {
    partId: string | null;
    face: SelectedFace | null;
    worldPoint: Vec3 | null;
    worldNormal: Vec3 | null;
  } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);
    const visibleMeshes = this.pickableMeshes.filter((m) => {
      const entry = this.partsMap.get(m.userData.partId);
      return entry && entry.pivotGroup.visible && m.visible;
    });

    const hits = this.raycaster.intersectObjects(visibleMeshes, false);
    const clipPlane = this.sectionState?.enabled ? this.sectionManager.plane : null;

    for (const hit of hits) {
      if (clipPlane && clipPlane.distanceToPoint(hit.point) < -1e-4) {
        continue;
      }
      const partId = hit.object.userData.partId as string;
      const entry = this.partsMap.get(partId);
      const triIdx = hit.faceIndex ?? -1;
      const faceId = entry && triIdx >= 0 && triIdx < entry.faceIds.length ? entry.faceIds[triIdx] : triIdx;
      const wp: Vec3 = [hit.point.x, hit.point.y, hit.point.z];
      let wn: Vec3 = [0, 0, 1];
      if (hit.face) {
        const normalMat = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
        const nVec = hit.face.normal.clone().applyMatrix3(normalMat).normalize();
        wn = [nVec.x, nVec.y, nVec.z];
      }
      return {
        partId,
        face: { part_id: partId, face_id: faceId, point: wp, normal: wn },
        worldPoint: wp,
        worldNormal: wn,
      };
    }

    return { partId: null, face: null, worldPoint: null, worldNormal: null };
  }

  private handlePointerDown = (ev: PointerEvent): void => {
    this.pointerDownPos = { x: ev.clientX, y: ev.clientY };
  };

  private handlePointerUp = (ev: PointerEvent): void => {
    if (ev.button !== 0 || this.isDraggingGizmo) return;
    const dx = ev.clientX - this.pointerDownPos.x;
    const dy = ev.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 5) return; // was a drag/orbit

    if (this.mouseMode !== 'select' && this.toolMode === 'none') {
      return;
    }

    const picked = this.pickAtEvent(ev);
    this.callbacks.onPick(
      picked.partId,
      ev.ctrlKey || ev.metaKey,
      picked.face,
      picked.worldPoint,
      picked.worldNormal
    );
  };

  private handleContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
    const picked = this.pickAtEvent(ev);
    this.callbacks.onContextMenu(ev.clientX, ev.clientY, picked.partId);
  };

  public exportPng(measurements: MeasurementItem[], markups: MarkupItem[], baseFilename: string): void {
    // Ensure a fresh WebGL frame before compositing
    this.renderer.render(this.scene, this.camera);

    const glCanvas = this.renderer.domElement;
    const w = glCanvas.width;
    const h = glCanvas.height;
    const scaleX = w / Math.max(this.container.clientWidth, 1);
    const scaleY = h / Math.max(this.container.clientHeight, 1);

    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    // 1. Exact blue-gray CAD viewport gradient backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#7E9BB8');
    grad.addColorStop(0.55, '#BCCCE0');
    grad.addColorStop(1, '#E3EAF2');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 2. WebGL 3D render
    ctx.drawImage(glCanvas, 0, 0, w, h);

    // 3. 2D measurement badges
    ctx.textBaseline = 'middle';
    for (const m of measurements) {
      const mid: Vec3 = [
        (m.p1[0] + m.p2[0]) * 0.5,
        (m.p1[1] + m.p2[1]) * 0.5,
        (m.p1[2] + m.p2[2]) * 0.5,
      ];
      const sp = this.projectPoint(mid);
      if (!sp.visible) continue;
      const sx = sp.x * scaleX;
      const sy = sp.y * scaleY - 22 * scaleY;
      const line1 = `${m.distance.toFixed(2)} mm`;
      const line2 = `ΔX ${m.dx.toFixed(2)} / ΔY ${m.dy.toFixed(2)} / ΔZ ${m.dz.toFixed(2)}`;
      ctx.font = `bold ${Math.round(11 * scaleY)}px "Microsoft JhengHei", sans-serif`;
      const w1 = ctx.measureText(line1).width;
      ctx.font = `${Math.round(10 * scaleY)}px "Microsoft JhengHei", sans-serif`;
      const w2 = ctx.measureText(line2).width;
      const bw = Math.max(w1, w2) + 14 * scaleX;
      const bh = 32 * scaleY;
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = Math.max(1.5 * scaleX, 1);
      ctx.beginPath();
      ctx.roundRect(sx - bw / 2, sy - bh / 2, bw, bh, 5 * scaleX);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1d4ed8';
      ctx.font = `bold ${Math.round(11 * scaleY)}px "Microsoft JhengHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(line1, sx, sy - 6 * scaleY);
      ctx.fillStyle = '#475569';
      ctx.font = `${Math.round(9.5 * scaleY)}px "Microsoft JhengHei", sans-serif`;
      ctx.fillText(line2, sx, sy + 7 * scaleY);
    }

    // 4. 2D markup pins
    markups.forEach((mk, idx) => {
      const sp = this.projectPoint(mk.position);
      if (!sp.visible) return;
      const sx = sp.x * scaleX;
      const sy = sp.y * scaleY;
      const r = 9 * scaleX;
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 * scaleX;
      ctx.beginPath();
      ctx.arc(sx, sy - r, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${Math.round(9 * scaleY)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(String(idx + 1), sx, sy - r);

      const labelText = mk.text || '標註';
      ctx.font = `${Math.round(11 * scaleY)}px "Microsoft JhengHei", sans-serif`;
      const tw = ctx.measureText(labelText).width + 12 * scaleX;
      const th = 22 * scaleY;
      const lx = sx + 12 * scaleX;
      const ly = sy - r - th / 2;
      ctx.fillStyle = 'rgba(255,251,235,0.95)';
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = Math.max(1.2 * scaleX, 1);
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, th, 4 * scaleX);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#78350f';
      ctx.textAlign = 'left';
      ctx.fillText(labelText, lx + 6 * scaleX, ly + th / 2);
    });

    out.toBlob((blob) => {
      if (!blob) return;
      const cleanName = baseFilename.replace(/\.(stp|step)$/i, '') || 'cad_view';
      triggerBlobDownload(blob, `${cleanName}_view.png`);
    }, 'image/png');
  }

  public getGizmoState(): { enabled: boolean; mode: GizmoMode } {
    return { enabled: this.gizmoEnabled, mode: this.gizmoMode };
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animFrameId);
    this.resizeObserver.disconnect();
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('contextmenu', this.handleContextMenu);
    this.clearHighlightedFaces();
    this.clearModel();
    this.sectionManager.dispose();
    this.measureOverlay.dispose();
    this.transformControls.dispose();
    this.orbit.dispose();
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
