from __future__ import annotations

import base64
import math
import time
from pathlib import Path
from typing import Any, Optional

import numpy as np

from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.GCPnts import GCPnts_UniformDeflection
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.STEPControl import STEPControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_REVERSED, TopAbs_SHELL, TopAbs_SOLID
from OCP.TopExp import TopExp
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Shape
from OCP.TopTools import TopTools_IndexedMapOfShape
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import (
    XCAFDoc_ColorCurv,
    XCAFDoc_ColorGen,
    XCAFDoc_ColorSurf,
    XCAFDoc_DocumentTool,
)

from backend.models import (
    BoundingBoxDTO,
    ModelLoadResponse,
    PartMeshDTO,
    TreeNodeDTO,
)
from backend.session_store import LoadedModel, LoadedPart

DEFAULT_COLOR_HEX = "#9BA4B5"


def _encode_array_b64(arr: np.ndarray) -> str:
    if arr.size == 0:
        return ""
    return base64.b64encode(np.ascontiguousarray(arr).tobytes()).decode("ascii")


def _quantity_color_to_hex(color: Quantity_Color) -> str:
    try:
        vals = color.Values(Quantity_TOC_sRGB)
        r, g, b = float(vals[0]), float(vals[1]), float(vals[2])
    except Exception:
        r, g, b = float(color.Red()), float(color.Green()), float(color.Blue())
    ri = max(0, min(255, int(round(r * 255.0))))
    gi = max(0, min(255, int(round(g * 255.0))))
    bi = max(0, min(255, int(round(b * 255.0))))
    return f"#{ri:02X}{gi:02X}{bi:02X}"


def _get_label_name(label: TDF_Label, fallback: str) -> str:
    try:
        name_attr = TDataStd_Name()
        if label.FindAttribute(TDataStd_Name.GetID_s(), name_attr):
            raw = name_attr.Get().ToExtString()
            if raw and raw.strip():
                cleaned = raw.strip()
                if not (cleaned.startswith("=>[") and cleaned.endswith("]")):
                    return cleaned
    except Exception:
        pass
    return fallback


def _get_shape_color(color_tool: Any, shape_tool: Any, label: TDF_Label, is_instance: bool = False) -> Optional[str]:
    if shape_tool is None:
        return None
    try:
        shp = shape_tool.GetShape_s(label)
        if shp.IsNull():
            return None
    except Exception:
        return None

    qc = Quantity_Color()
    for c_type in (XCAFDoc_ColorSurf, XCAFDoc_ColorGen, XCAFDoc_ColorCurv):
        if is_instance:
            try:
                if color_tool.GetInstanceColor(shp, c_type, qc):
                    return _quantity_color_to_hex(qc)
            except Exception:
                pass
        try:
            if color_tool.GetColor(shp, c_type, qc):
                return _quantity_color_to_hex(qc)
        except Exception:
            continue
    return None


def _compute_bbox_dto(shape: TopoDS_Shape) -> BoundingBoxDTO:
    box = Bnd_Box()
    BRepBndLib.Add_s(shape, box)
    if box.IsVoid():
        return BoundingBoxDTO(
            min=[0.0, 0.0, 0.0],
            max=[0.0, 0.0, 0.0],
            size=[0.0, 0.0, 0.0],
            center=[0.0, 0.0, 0.0],
        )
    xmin, ymin, zmin, xmax, ymax, zmax = box.Get()
    sx = max(0.0, xmax - xmin)
    sy = max(0.0, ymax - ymin)
    sz = max(0.0, zmax - zmin)
    return BoundingBoxDTO(
        min=[round(xmin, 6), round(ymin, 6), round(zmin, 6)],
        max=[round(xmax, 6), round(ymax, 6), round(zmax, 6)],
        size=[round(sx, 6), round(sy, 6), round(sz, 6)],
        center=[
            round((xmin + xmax) * 0.5, 6),
            round((ymin + ymax) * 0.5, 6),
            round((zmin + zmax) * 0.5, 6),
        ],
    )


def _compute_assembly_bbox(parts: list[LoadedPart]) -> BoundingBoxDTO:
    if not parts:
        return BoundingBoxDTO(
            min=[0.0, 0.0, 0.0],
            max=[0.0, 0.0, 0.0],
            size=[0.0, 0.0, 0.0],
            center=[0.0, 0.0, 0.0],
        )
    xmin = min(p.bbox.min[0] for p in parts)
    ymin = min(p.bbox.min[1] for p in parts)
    zmin = min(p.bbox.min[2] for p in parts)
    xmax = max(p.bbox.max[0] for p in parts)
    ymax = max(p.bbox.max[1] for p in parts)
    zmax = max(p.bbox.max[2] for p in parts)
    return BoundingBoxDTO(
        min=[round(xmin, 6), round(ymin, 6), round(zmin, 6)],
        max=[round(xmax, 6), round(ymax, 6), round(zmax, 6)],
        size=[round(xmax - xmin, 6), round(ymax - ymin, 6), round(zmax - zmin, 6)],
        center=[
            round((xmin + xmax) * 0.5, 6),
            round((ymin + ymax) * 0.5, 6),
            round((zmin + zmax) * 0.5, 6),
        ],
    )


def _compute_mass_props(shape: TopoDS_Shape) -> tuple[float, float]:
    vol = 0.0
    area = 0.0
    try:
        vprops = GProp_GProps()
        BRepGProp.VolumeProperties_s(shape, vprops)
        mass = float(vprops.Mass())
        if math.isfinite(mass):
            vol = abs(mass)
    except Exception:
        vol = 0.0
    try:
        sprops = GProp_GProps()
        BRepGProp.SurfaceProperties_s(shape, sprops)
        smass = float(sprops.Mass())
        if math.isfinite(smass):
            area = abs(smass)
    except Exception:
        area = 0.0
    return round(vol, 4), round(area, 4)


def _tessellate_shape(
    shape: TopoDS_Shape,
    bbox: BoundingBoxDTO,
) -> tuple[
    list[Any],
    np.ndarray,
    np.ndarray,
    np.ndarray,
    np.ndarray,
    np.ndarray,
    int,
]:
    sx, sy, sz = bbox.size
    diag = math.sqrt(sx * sx + sy * sy + sz * sz)
    linear_deflection = max(0.05, min(1.5, diag * 0.0025 if diag > 0 else 0.1))

    mesh = BRepMesh_IncrementalMesh(shape, linear_deflection, False, 0.35, True)
    mesh.Perform()

    face_map = TopTools_IndexedMapOfShape()
    TopExp.MapShapes_s(shape, TopAbs_FACE, face_map)

    faces: list[Any] = []
    pos_chunks: list[np.ndarray] = []
    norm_chunks: list[np.ndarray] = []
    idx_chunks: list[np.ndarray] = []
    fid_chunks: list[np.ndarray] = []

    vertex_offset = 0
    total_triangles = 0

    for fi in range(1, face_map.Extent() + 1):
        face = TopoDS.Face_s(face_map.FindKey(fi))
        face_id = fi - 1
        faces.append(face)

        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is None:
            continue

        nb_nodes = tri.NbNodes()
        nb_tris = tri.NbTriangles()
        if nb_nodes == 0 or nb_tris == 0:
            continue

        has_loc = not loc.IsIdentity()
        trsf = loc.Transformation() if has_loc else None

        verts = np.empty((nb_nodes, 3), dtype=np.float32)
        if has_loc and trsf is not None:
            for ni in range(1, nb_nodes + 1):
                p = tri.Node(ni).Transformed(trsf)
                verts[ni - 1, 0] = p.X()
                verts[ni - 1, 1] = p.Y()
                verts[ni - 1, 2] = p.Z()
        else:
            for ni in range(1, nb_nodes + 1):
                p = tri.Node(ni)
                verts[ni - 1, 0] = p.X()
                verts[ni - 1, 1] = p.Y()
                verts[ni - 1, 2] = p.Z()

        is_reversed = face.Orientation() == TopAbs_REVERSED
        tris = np.empty((nb_tris, 3), dtype=np.int64)
        for ti in range(1, nb_tris + 1):
            n1, n2, n3 = tri.Triangle(ti).Get()
            if is_reversed:
                tris[ti - 1, 0] = n1 - 1
                tris[ti - 1, 1] = n3 - 1
                tris[ti - 1, 2] = n2 - 1
            else:
                tris[ti - 1, 0] = n1 - 1
                tris[ti - 1, 1] = n2 - 1
                tris[ti - 1, 2] = n3 - 1

        # Compute per-vertex smooth normals within this face (crisp seams across faces)
        v0 = verts[tris[:, 0]]
        v1 = verts[tris[:, 1]]
        v2 = verts[tris[:, 2]]
        fn = np.cross(v1 - v0, v2 - v0)
        norms = np.zeros((nb_nodes, 3), dtype=np.float32)
        np.add.at(norms, tris[:, 0], fn)
        np.add.at(norms, tris[:, 1], fn)
        np.add.at(norms, tris[:, 2], fn)
        lengths = np.linalg.norm(norms, axis=1, keepdims=True)
        valid = lengths[:, 0] > 1e-12
        norms[valid] /= lengths[valid]
        if not np.all(valid):
            norms[~valid] = np.array([0.0, 0.0, 1.0], dtype=np.float32)

        global_tris = (tris + vertex_offset).astype(np.uint32, copy=False)
        fids = np.full(nb_tris, face_id, dtype=np.int32)

        pos_chunks.append(verts.reshape(-1))
        norm_chunks.append(norms.reshape(-1))
        idx_chunks.append(global_tris.reshape(-1))
        fid_chunks.append(fids)

        vertex_offset += nb_nodes
        total_triangles += nb_tris

    if pos_chunks:
        positions = np.concatenate(pos_chunks).astype(np.float32, copy=False)
        normals = np.concatenate(norm_chunks).astype(np.float32, copy=False)
        indices = np.concatenate(idx_chunks).astype(np.uint32, copy=False)
        face_ids = np.concatenate(fid_chunks).astype(np.int32, copy=False)
    else:
        positions = np.empty(0, dtype=np.float32)
        normals = np.empty(0, dtype=np.float32)
        indices = np.empty(0, dtype=np.uint32)
        face_ids = np.empty(0, dtype=np.int32)

    edge_positions = _extract_edges(shape, max(0.05, min(2.0, diag * 0.002 if diag > 0 else 0.1)))
    return faces, positions, normals, indices, face_ids, edge_positions, total_triangles


def _extract_edges(shape: TopoDS_Shape, deflection: float) -> np.ndarray:
    edge_map = TopTools_IndexedMapOfShape()
    TopExp.MapShapes_s(shape, TopAbs_EDGE, edge_map)
    segments: list[float] = []

    for ei in range(1, edge_map.Extent() + 1):
        edge = TopoDS.Edge_s(edge_map.FindKey(ei))
        try:
            if BRep_Tool.Degenerated_s(edge):
                continue
        except Exception:
            pass

        pts: list[tuple[float, float, float]] = []
        try:
            adaptor = BRepAdaptor_Curve(edge)
            algo = GCPnts_UniformDeflection(adaptor, deflection)
            if algo.IsDone() and algo.NbPoints() >= 2:
                for pi in range(1, algo.NbPoints() + 1):
                    p = algo.Value(pi)
                    pts.append((float(p.X()), float(p.Y()), float(p.Z())))
        except Exception:
            pts = []

        if len(pts) < 2:
            try:
                loc = TopLoc_Location()
                poly = BRep_Tool.Polygon3D_s(edge, loc)
                if poly is not None and poly.NbNodes() >= 2:
                    has_loc = not loc.IsIdentity()
                    trsf = loc.Transformation() if has_loc else None
                    for pi in range(1, poly.NbNodes() + 1):
                        p = poly.Nodes().Value(pi)
                        if has_loc and trsf is not None:
                            p = p.Transformed(trsf)
                        pts.append((float(p.X()), float(p.Y()), float(p.Z())))
            except Exception:
                pts = []

        if len(pts) >= 2:
            for i in range(len(pts) - 1):
                p0 = pts[i]
                p1 = pts[i + 1]
                segments.extend((p0[0], p0[1], p0[2], p1[0], p1[1], p1[2]))

    if not segments:
        return np.empty(0, dtype=np.float32)
    return np.asarray(segments, dtype=np.float32)


def _create_part_record(
    part_id: str,
    node_id: str,
    name: str,
    hierarchy_path: str,
    level: int,
    color: str,
    shape: TopoDS_Shape,
) -> tuple[LoadedPart, PartMeshDTO]:
    bbox = _compute_bbox_dto(shape)
    vol, area = _compute_mass_props(shape)
    faces, positions, normals, indices, face_ids, edge_positions, tri_count = _tessellate_shape(
        shape, bbox
    )

    loaded_part = LoadedPart(
        part_id=part_id,
        node_id=node_id,
        name=name,
        hierarchy_path=hierarchy_path,
        level=level,
        color=color,
        shape=shape,
        faces=faces,
        bbox=bbox,
        volume_mm3=vol,
        surface_area_mm2=area,
        triangle_count=tri_count,
        face_count=len(faces),
    )

    mesh_dto = PartMeshDTO(
        part_id=part_id,
        node_id=node_id,
        name=name,
        hierarchy_path=hierarchy_path,
        color=color,
        positions_b64=_encode_array_b64(positions),
        normals_b64=_encode_array_b64(normals),
        indices_b64=_encode_array_b64(indices),
        face_ids_b64=_encode_array_b64(face_ids),
        edge_positions_b64=_encode_array_b64(edge_positions),
        triangle_count=tri_count,
        face_count=len(faces),
        bbox=bbox,
        volume_mm3=vol,
        surface_area_mm2=area,
    )
    return loaded_part, mesh_dto


def _has_faces(shape: TopoDS_Shape) -> bool:
    if shape.IsNull():
        return False
    fmap = TopTools_IndexedMapOfShape()
    TopExp.MapShapes_s(shape, TopAbs_FACE, fmap)
    return fmap.Extent() > 0


def parse_step_file(file_path: Path, model_id: str, display_filename: str) -> tuple[LoadedModel, ModelLoadResponse]:
    t0 = time.perf_counter()

    loaded_parts: dict[str, LoadedPart] = {}
    part_order: list[str] = []
    part_meshes: list[PartMeshDTO] = []
    tree_roots: list[TreeNodeDTO] = []

    part_counter = 0
    node_counter = 0

    def next_part_id() -> str:
        nonlocal part_counter
        part_counter += 1
        return f"part_{part_counter}"

    def next_node_id() -> str:
        nonlocal node_counter
        node_counter += 1
        return f"node_{node_counter}"

    # 1. Primary path: XCAF STEPCAFControl_Reader (preserves hierarchy, names, colors)
    try:
        app = XCAFApp_Application.GetApplication_s()
        doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
        app.NewDocument(TCollection_ExtendedString("MDTV-XCAF"), doc)

        reader = STEPCAFControl_Reader()
        reader.SetColorMode(True)
        reader.SetNameMode(True)
        reader.SetLayerMode(True)

        status = reader.ReadFile(str(file_path))
        if status == IFSelect_RetDone and reader.Transfer(doc):
            shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
            color_tool = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())

            def visit_label(
                label: TDF_Label,
                parent_loc: TopLoc_Location,
                parent_color: str,
                parent_path: str,
                level: int,
            ) -> Optional[TreeNodeDTO]:
                inst_color = _get_shape_color(color_tool, shape_tool, label, is_instance=True)
                inst_name = _get_label_name(label, "")

                if shape_tool.IsReference_s(label):
                    ref_label = TDF_Label()
                    if not shape_tool.GetReferredShape_s(label, ref_label):
                        return None
                    inst_loc = shape_tool.GetLocation_s(label)
                    new_loc = parent_loc.Multiplied(inst_loc)
                    ref_name = _get_label_name(ref_label, f"Part_{part_counter + 1}")
                    node_name = inst_name or ref_name
                    ref_color = _get_shape_color(color_tool, shape_tool, ref_label, is_instance=False)
                    resolved_color = inst_color or ref_color or parent_color
                    target_label = ref_label
                else:
                    new_loc = parent_loc
                    node_name = inst_name or f"Part_{part_counter + 1}"
                    resolved_color = inst_color or parent_color
                    target_label = label

                current_path = f"{parent_path} / {node_name}" if parent_path else node_name
                node_id = next_node_id()

                if shape_tool.IsAssembly_s(target_label):
                    comps = TDF_LabelSequence()
                    shape_tool.GetComponents_s(target_label, comps)
                    children: list[TreeNodeDTO] = []
                    for ci in range(1, comps.Length() + 1):
                        child_node = visit_label(
                            comps.Value(ci),
                            new_loc,
                            resolved_color,
                            current_path,
                            level + 1,
                        )
                        if child_node is not None:
                            children.append(child_node)
                    if not children:
                        return None
                    return TreeNodeDTO(
                        id=node_id,
                        name=node_name,
                        node_type="assembly",
                        part_id=None,
                        color=resolved_color,
                        visible=True,
                        children=children,
                    )

                # Leaf part
                shape = shape_tool.GetShape_s(target_label)
                if shape.IsNull():
                    return None
                if not new_loc.IsIdentity():
                    shape = shape.Moved(new_loc)
                if not _has_faces(shape):
                    return None

                part_id = next_part_id()
                loaded_part, mesh_dto = _create_part_record(
                    part_id=part_id,
                    node_id=node_id,
                    name=node_name,
                    hierarchy_path=current_path,
                    level=level,
                    color=resolved_color,
                    shape=shape,
                )
                loaded_parts[part_id] = loaded_part
                part_order.append(part_id)
                part_meshes.append(mesh_dto)

                return TreeNodeDTO(
                    id=node_id,
                    name=node_name,
                    node_type="part",
                    part_id=part_id,
                    color=resolved_color,
                    visible=True,
                    children=[],
                )

            free_shapes = TDF_LabelSequence()
            shape_tool.GetFreeShapes(free_shapes)
            for i in range(1, free_shapes.Length() + 1):
                node = visit_label(
                    free_shapes.Value(i),
                    TopLoc_Location(),
                    DEFAULT_COLOR_HEX,
                    "",
                    0,
                )
                if node is not None:
                    tree_roots.append(node)
    except Exception:
        # Fall through to STEPControl_Reader fallback if XCAF fails
        loaded_parts.clear()
        part_order.clear()
        part_meshes.clear()
        tree_roots.clear()
        part_counter = 0
        node_counter = 0

    # 2. Fallback path: plain STEPControl_Reader if XCAF yielded 0 parts
    if not loaded_parts:
        sreader = STEPControl_Reader()
        status = sreader.ReadFile(str(file_path))
        if status != IFSelect_RetDone:
            raise ValueError(f"Failed to read STEP file: {display_filename}")
        sreader.TransferRoots()
        root_shape = sreader.OneShape()
        if root_shape.IsNull():
            raise ValueError(f"STEP file contains no valid geometry: {display_filename}")

        solid_map = TopTools_IndexedMapOfShape()
        TopExp.MapShapes_s(root_shape, TopAbs_SOLID, solid_map)

        extracted: list[TopoDS_Shape] = []
        if solid_map.Extent() > 0:
            for si in range(1, solid_map.Extent() + 1):
                extracted.append(solid_map.FindKey(si))
        else:
            shell_map = TopTools_IndexedMapOfShape()
            TopExp.MapShapes_s(root_shape, TopAbs_SHELL, shell_map)
            if shell_map.Extent() > 0:
                for si in range(1, shell_map.Extent() + 1):
                    extracted.append(shell_map.FindKey(si))
            elif _has_faces(root_shape):
                extracted.append(root_shape)

        root_name = Path(display_filename).stem
        root_node_id = next_node_id()
        children: list[TreeNodeDTO] = []

        for idx, shp in enumerate(extracted, start=1):
            if not _has_faces(shp):
                continue
            part_id = next_part_id()
            node_id = next_node_id()
            pname = f"{root_name}_Part_{idx}"
            hpath = f"{root_name} / {pname}"
            loaded_part, mesh_dto = _create_part_record(
                part_id=part_id,
                node_id=node_id,
                name=pname,
                hierarchy_path=hpath,
                level=1,
                color=DEFAULT_COLOR_HEX,
                shape=shp,
            )
            loaded_parts[part_id] = loaded_part
            part_order.append(part_id)
            part_meshes.append(mesh_dto)
            children.append(
                TreeNodeDTO(
                    id=node_id,
                    name=pname,
                    node_type="part",
                    part_id=part_id,
                    color=DEFAULT_COLOR_HEX,
                    visible=True,
                    children=[],
                )
            )

        if children:
            tree_roots.append(
                TreeNodeDTO(
                    id=root_node_id,
                    name=root_name,
                    node_type="assembly",
                    part_id=None,
                    color=DEFAULT_COLOR_HEX,
                    visible=True,
                    children=children,
                )
            )

    assembly_bbox = _compute_assembly_bbox(list(loaded_parts.values()))
    total_triangles = sum(p.triangle_count for p in loaded_parts.values())
    load_time_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    loaded_model = LoadedModel(
        model_id=model_id,
        filename=display_filename,
        assembly_bbox=assembly_bbox,
        tree=tree_roots,
        parts=loaded_parts,
        part_order=part_order,
    )
    response = ModelLoadResponse(
        model_id=model_id,
        filename=display_filename,
        load_time_ms=load_time_ms,
        total_triangles=total_triangles,
        assembly_bbox=assembly_bbox,
        tree=tree_roots,
        parts=part_meshes,
    )
    return loaded_model, response
