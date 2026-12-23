from __future__ import annotations

import math
from typing import Any

from OCP.BRepBndLib import BRepBndLib
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.BRepExtrema import BRepExtrema_DistShapeShape
from OCP.BRepGProp import BRepGProp_Face
from OCP.Bnd import Bnd_Box
from OCP.TopAbs import TopAbs_REVERSED
from OCP.TopoDS import TopoDS, TopoDS_Face, TopoDS_Shape
from OCP.gp import gp, gp_Pnt, gp_Trsf, gp_Vec

from backend.models import DeltaDTO, FaceNormalResponse, MeasureFacesResponse, TransformDTO


def build_user_trsf(transform: TransformDTO, pivot_center: list[float] | tuple[float, float, float]) -> gp_Trsf:
    """
    Build gp_Trsf matching Three.js Euler(rx, ry, rz, 'XYZ') around pivot_center:
      1. Translate by -pivot_center
      2. Rotate intrinsic XYZ: Rx(rx) * Ry(ry) * Rz(rz) (degrees -> radians)
      3. Translate by +pivot_center + (dx, dy, dz)
    """
    cx, cy, cz = float(pivot_center[0]), float(pivot_center[1]), float(pivot_center[2])
    rx = math.radians(float(transform.rx))
    ry = math.radians(float(transform.ry))
    rz = math.radians(float(transform.rz))

    t_to_origin = gp_Trsf()
    t_to_origin.SetTranslation(gp_Vec(-cx, -cy, -cz))

    t_rx = gp_Trsf()
    if abs(rx) > 1e-12:
        t_rx.SetRotation(gp.OX_s(), rx)

    t_ry = gp_Trsf()
    if abs(ry) > 1e-12:
        t_ry.SetRotation(gp.OY_s(), ry)

    t_rz = gp_Trsf()
    if abs(rz) > 1e-12:
        t_rz.SetRotation(gp.OZ_s(), rz)

    t_back = gp_Trsf()
    t_back.SetTranslation(gp_Vec(cx + float(transform.dx), cy + float(transform.dy), cz + float(transform.dz)))

    # In OCCT, a.Multiplied(b) applies b first, then a.
    # Intrinsic XYZ matches Three.js Matrix4.makeRotationFromEuler(Euler(rx, ry, rz, 'XYZ')) = Rx * Ry * Rz.
    rot = t_rx.Multiplied(t_ry).Multiplied(t_rz)
    return t_back.Multiplied(rot).Multiplied(t_to_origin)


def is_identity_transform(transform: TransformDTO) -> bool:
    return (
        abs(transform.dx) < 1e-9
        and abs(transform.dy) < 1e-9
        and abs(transform.dz) < 1e-9
        and abs(transform.rx) < 1e-9
        and abs(transform.ry) < 1e-9
        and abs(transform.rz) < 1e-9
    )


def apply_user_transform(
    shape: TopoDS_Shape,
    transform: TransformDTO,
    pivot_center: list[float] | tuple[float, float, float],
) -> TopoDS_Shape:
    """Return a transformed copy of shape using Three.js-compatible pivoted transform."""
    if is_identity_transform(transform):
        return shape
    trsf = build_user_trsf(transform, pivot_center)
    transformer = BRepBuilderAPI_Transform(shape, trsf, True)
    transformer.Build()
    return transformer.Shape()


def compute_face_distance(
    face_a: TopoDS_Face,
    transform_a: TransformDTO,
    pivot_a: list[float],
    face_b: TopoDS_Face,
    transform_b: TransformDTO,
    pivot_b: list[float],
) -> MeasureFacesResponse:
    """Compute exact minimum 3D distance between two B-Rep faces."""
    fa = TopoDS.Face_s(apply_user_transform(face_a, transform_a, pivot_a))
    fb = TopoDS.Face_s(apply_user_transform(face_b, transform_b, pivot_b))

    dist_calc = BRepExtrema_DistShapeShape(fa, fb)
    dist_calc.Perform()
    if not dist_calc.IsDone() or dist_calc.NbSolution() == 0:
        raise ValueError("Failed to compute minimum distance between selected faces.")

    distance = float(dist_calc.Value())
    p1 = dist_calc.PointOnShape1(1)
    p2 = dist_calc.PointOnShape2(1)

    p1_xyz = [round(float(p1.X()), 6), round(float(p1.Y()), 6), round(float(p1.Z()), 6)]
    p2_xyz = [round(float(p2.X()), 6), round(float(p2.Y()), 6), round(float(p2.Z()), 6)]
    dx = round(float(p2.X() - p1.X()), 6)
    dy = round(float(p2.Y() - p1.Y()), 6)
    dz = round(float(p2.Z() - p1.Z()), 6)

    return MeasureFacesResponse(
        distance_mm=round(distance, 6),
        delta=DeltaDTO(dx=dx, dy=dy, dz=dz),
        point1=p1_xyz,
        point2=p2_xyz,
    )


def compute_face_normal(
    face: TopoDS_Face,
    transform: TransformDTO,
    pivot_center: list[float],
) -> FaceNormalResponse:
    """Compute outward unit normal and approximate center point of a B-Rep face."""
    prop_face = BRepGProp_Face(face)
    umin, umax, vmin, vmax = prop_face.Bounds()
    u_mid = 0.5 * (umin + umax)
    v_mid = 0.5 * (vmin + vmax)

    pnt = gp_Pnt()
    v_norm = gp_Vec()
    prop_face.Normal(u_mid, v_mid, pnt, v_norm)

    if v_norm.Magnitude() < 1e-12:
        # Fallback: compute bbox center and arbitrary unit Z
        box = Bnd_Box()
        BRepBndLib.Add_s(face, box)
        if not box.IsVoid():
            xmin, ymin, zmin, xmax, ymax, zmax = box.Get()
            pnt = gp_Pnt((xmin + xmax) * 0.5, (ymin + ymax) * 0.5, (zmin + zmax) * 0.5)
        v_norm = gp_Vec(0.0, 0.0, 1.0)
    else:
        v_norm.Normalize()
        if face.Orientation() == TopAbs_REVERSED:
            v_norm.Reverse()

    if not is_identity_transform(transform):
        trsf = build_user_trsf(transform, pivot_center)
        pnt = pnt.Transformed(trsf)
        v_norm = v_norm.Transformed(trsf)
        if v_norm.Magnitude() > 1e-12:
            v_norm.Normalize()

    return FaceNormalResponse(
        normal=[round(float(v_norm.X()), 6), round(float(v_norm.Y()), 6), round(float(v_norm.Z()), 6)],
        center=[round(float(pnt.X()), 6), round(float(pnt.Y()), 6), round(float(pnt.Z()), 6)],
    )
