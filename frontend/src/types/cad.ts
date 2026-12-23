export type Vec3 = [number, number, number];

export interface BBox {
  min: Vec3;
  max: Vec3;
  size: Vec3;
  center: Vec3;
}

export interface TreeNode {
  id: string;
  name: string;
  node_type: 'assembly' | 'sub_assembly' | 'part' | string;
  part_id: string | null;
  color: string | null;
  visible: boolean;
  children: TreeNode[];
}

export interface PartData {
  part_id: string;
  node_id: string;
  name: string;
  hierarchy_path: string;
  color: string;
  positions_b64: string;
  normals_b64: string;
  indices_b64: string;
  face_ids_b64: string;
  edge_positions_b64: string;
  triangle_count: number;
  face_count: number;
  bbox: BBox;
  volume_mm3: number;
  surface_area_mm2: number;
}

export interface ModelLoadResponse {
  model_id: string;
  filename: string;
  load_time_ms: number;
  total_triangles: number;
  assembly_bbox: BBox;
  tree: TreeNode[];
  parts: PartData[];
}

export interface LocalFileInfo {
  name: string;
  size_bytes: number;
}

export interface PartTransform {
  dx: number;
  dy: number;
  dz: number;
  rx: number;
  ry: number;
  rz: number;
}

export interface PartOverride {
  part_id: string;
  visible: boolean;
  color: string;
  transform: PartTransform;
}

export interface PartVisualState {
  visible: boolean;
  color: string;
  originalColor: string;
  transparency: number; // 0 to 90 (%)
  transform: PartTransform;
}

export interface FaceRef {
  part_id: string;
  face_id: number;
  transform: PartTransform;
}

export interface FaceMeasureResponse {
  distance_mm: number;
  delta: { dx: number; dy: number; dz: number };
  point1: Vec3;
  point2: Vec3;
}

export interface FaceNormalResponse {
  normal: Vec3;
  center: Vec3;
}

export interface SelectedFace {
  part_id: string;
  face_id: number;
  point: Vec3;
  normal: Vec3;
}

export type RibbonTab = 'home' | 'section' | 'transform' | 'tools';
export type DisplayMode = 'shaded_edges' | 'shaded' | 'wireframe' | 'translucent';
export type MouseMode = 'select' | 'rotate' | 'pan' | 'zoom';
export type ViewPreset = 'iso' | 'top' | 'front' | 'right' | 'bottom' | 'back' | 'left' | 'normal_to_face' | 'fit';
export type SectionPlaneType = 'XY' | 'YZ' | 'ZX' | 'face';
export type GizmoMode = 'translate' | 'rotate';
export type ToolMode = 'none' | 'measure_point' | 'measure_face' | 'markup';

export interface SectionState {
  enabled: boolean;
  planeType: SectionPlaneType;
  position: number; // mm along normal
  minPos: number;
  maxPos: number;
  flipped: boolean;
  showContour: boolean;
  showCap: boolean;
  customNormal?: Vec3;
  customOrigin?: Vec3;
}

export interface MeasurementItem {
  id: string;
  kind: 'point' | 'face';
  p1: Vec3;
  p2: Vec3;
  distance: number;
  dx: number;
  dy: number;
  dz: number;
  faceA?: { part_id: string; face_id: number };
  faceB?: { part_id: string; face_id: number };
  screenMid?: { x: number; y: number; visible: boolean };
  screenP1?: { x: number; y: number; visible: boolean };
  screenP2?: { x: number; y: number; visible: boolean };
}

export interface MarkupItem {
  id: string;
  partId: string | null;
  partName: string;
  position: Vec3;
  normal: Vec3;
  text: string;
  createdAt: string;
  screenPos?: { x: number; y: number; visible: boolean };
}

export interface ContextMenuState {
  x: number;
  y: number;
  targetPartIds: string[];
  label: string;
}

export const ZERO_TRANSFORM: PartTransform = {
  dx: 0,
  dy: 0,
  dz: 0,
  rx: 0,
  ry: 0,
  rz: 0,
};
