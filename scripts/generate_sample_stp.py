#!/usr/bin/env python3
"""Generate a realistic ~120x90x65 mm engineering test assembly (sample_assembly.stp).

Hierarchy (3 levels) and colors:
- Thermal_Module_Assy (root assembly)
  - Outer_Housing (#9BA4B5): hollow shell with vent slots, 4 corner bosses w/ M4 holes
  - Cooling_SubAssy (sub-assembly)
    - Heatsink_Base_Fins (#3B82F6): base plate + 8 vertical cooling fins
    - Fan_Rotor_SubAssy (sub-sub-assembly)
      - Fan_Hub (#374151): central cylindrical hub
      - Fan_Blades (#F97316): 7 angled blades around the hub
    - Copper_Heatpipe (#B87333): bent U-shaped cylindrical heatpipe
  - Fasteners_SubAssy (sub-assembly)
    - M4_Screw_1 .. M4_Screw_4 (#D1D5DB): 4 socket-head screws aligned with mounting holes
"""

from __future__ import annotations

import math
from pathlib import Path

from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import (
    XCAFDoc_ColorGen,
    XCAFDoc_ColorSurf,
    XCAFDoc_DocumentTool,
)

import cadquery as cq


# Overall dimensions (mm)
HOUSING_LEN = 120.0  # X: -60 .. +60
HOUSING_WID = 90.0   # Y: -45 .. +45
HOUSING_HGT = 60.0   # Z: 0 .. 60
WALL_THK = 4.0
CORNER_FILLET = 6.0

# 4 corner mounting boss positions (X, Y)
MOUNT_POSITIONS = [
    (-51.0, -36.0),
    (51.0, -36.0),
    (51.0, 36.0),
    (-51.0, 36.0),
]
BOSS_RADIUS = 6.5
M4_CLEARANCE_DIA = 4.5


def hex_to_quantity_color(hex_color: str) -> Quantity_Color:
    """Convert '#RRGGBB' hex string to OCP Quantity_Color in sRGB space."""
    h = hex_color.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0
    return Quantity_Color(r, g, b, Quantity_TOC_sRGB)


def build_outer_housing() -> cq.Workplane:
    """Hollow outer shell with top fan opening, vent slots, and 4 M4 corner bosses."""
    outer = (
        cq.Workplane("XY")
        .box(HOUSING_LEN, HOUSING_WID, HOUSING_HGT, centered=(True, True, False))
        .edges("|Z")
        .fillet(CORNER_FILLET)
    )

    # Interior cavity (open bottom for clear internal inspection, 4 mm top wall)
    inner = (
        cq.Workplane("XY")
        .box(
            HOUSING_LEN - 2.0 * WALL_THK,
            HOUSING_WID - 2.0 * WALL_THK,
            HOUSING_HGT - WALL_THK,
            centered=(True, True, False),
        )
        .edges("|Z")
        .fillet(max(2.0, CORNER_FILLET - WALL_THK))
    )
    housing = outer.cut(inner)

    # Add 4 corner mounting bosses running full height inside the shell
    for mx, my in MOUNT_POSITIONS:
        boss = (
            cq.Workplane("XY")
            .center(mx, my)
            .circle(BOSS_RADIUS)
            .extrude(HOUSING_HGT)
        )
        housing = housing.union(boss)

    # Re-cut the outer profile trim in case bosses slightly protrude beyond corner fillet
    trim_mask = (
        cq.Workplane("XY")
        .box(HOUSING_LEN, HOUSING_WID, HOUSING_HGT, centered=(True, True, False))
        .edges("|Z")
        .fillet(CORNER_FILLET)
    )
    housing = housing.intersect(trim_mask)

    # Cut 4 M4 through-holes
    for mx, my in MOUNT_POSITIONS:
        hole = (
            cq.Workplane("XY")
            .center(mx, my)
            .circle(M4_CLEARANCE_DIA / 2.0)
            .extrude(HOUSING_HGT + 2.0)
            .translate((0, 0, -1.0))
        )
        housing = housing.cut(hole)

    # Top circular intake opening for fan rotor
    fan_cutout = (
        cq.Workplane("XY")
        .workplane(offset=HOUSING_HGT - WALL_THK - 1.0)
        .circle(26.5)
        .extrude(WALL_THK + 2.0)
    )
    housing = housing.cut(fan_cutout)

    # Top linear vent slots on left and right sides (clear of corner bosses)
    for x_pos in (-41.0, -34.0, 34.0, 41.0):
        slot = (
            cq.Workplane("XY")
            .workplane(offset=HOUSING_HGT - WALL_THK - 1.0)
            .center(x_pos, 0.0)
            .slot2D(42.0, 3.6, angle=90.0)
            .extrude(WALL_THK + 2.0)
        )
        housing = housing.cut(slot)

    # Front/back (±Y) side cooling vent slots
    for y_sign in (-1.0, 1.0):
        y_center = y_sign * (HOUSING_WID / 2.0)
        for z_pos in (16.0, 26.0, 36.0, 46.0):
            side_slot = (
                cq.Workplane("XZ")
                .center(0.0, z_pos)
                .slot2D(72.0, 4.0, angle=0.0)
                .extrude(WALL_THK * 3.0, both=True)
                .translate((0.0, y_center, 0.0))
            )
            housing = housing.cut(side_slot)

    # Left/right (±X) side vent slots
    for x_sign in (-1.0, 1.0):
        x_center = x_sign * (HOUSING_LEN / 2.0)
        for z_pos in (18.0, 30.0, 42.0):
            end_slot = (
                cq.Workplane("YZ")
                .center(0.0, z_pos)
                .slot2D(44.0, 4.0, angle=0.0)
                .extrude(WALL_THK * 3.0, both=True)
                .translate((x_center, 0.0, 0.0))
            )
            housing = housing.cut(end_slot)

    return housing


def build_heatsink() -> cq.Workplane:
    """Anodized blue base plate with 8 vertical cooling fins."""
    base_len = 86.0
    base_wid = 62.0
    base_thk = 6.0
    base_z = 3.0

    heatsink = (
        cq.Workplane("XY")
        .workplane(offset=base_z)
        .box(base_len, base_wid, base_thk, centered=(True, True, False))
        .edges("|Z")
        .fillet(2.0)
    )

    num_fins = 8
    fin_thk = 2.4
    fin_len = 58.0
    fin_hgt = 23.0  # Z = 9 .. 32
    fin_pitch = 10.0
    start_x = -0.5 * (num_fins - 1) * fin_pitch

    for i in range(num_fins):
        fx = start_x + i * fin_pitch
        fin = (
            cq.Workplane("XY")
            .workplane(offset=base_z + base_thk)
            .center(fx, 0.0)
            .box(fin_thk, fin_len, fin_hgt, centered=(True, True, False))
        )
        heatsink = heatsink.union(fin)

    return heatsink


def build_fan_hub() -> cq.Workplane:
    """Central dark charcoal cylindrical fan hub."""
    hub_r = 9.0
    hub_z = 35.5
    hub_h = 16.5  # Z = 35.5 .. 52.0

    hub = (
        cq.Workplane("XY")
        .workplane(offset=hub_z)
        .circle(hub_r)
        .extrude(hub_h)
        .edges(">Z")
        .chamfer(1.2)
    )

    # Small recessed ring detail on top face
    recess = (
        cq.Workplane("XY")
        .workplane(offset=hub_z + hub_h - 1.5)
        .circle(4.5)
        .extrude(2.0)
    )
    hub = hub.cut(recess)
    return hub


def build_fan_blades() -> cq.Workplane:
    """7 angled orange fan blades arranged radially around the hub."""
    num_blades = 7
    hub_center_z = 43.5
    inner_r = 8.0
    outer_r = 24.5
    blade_len = outer_r - inner_r
    blade_chord = 10.5
    blade_thk = 1.8
    pitch_deg = 28.0

    # Build one blade extending along +X, pitched around X axis, then array around Z
    single_blade = (
        cq.Workplane("XY")
        .box(blade_len, blade_chord, blade_thk, centered=(True, True, True))
        .translate((inner_r + blade_len / 2.0, 0.0, 0.0))
        .rotate((0.0, 0.0, 0.0), (1.0, 0.0, 0.0), pitch_deg)
        .translate((0.0, 0.0, hub_center_z))
    )

    # Small inner collar ring uniting all 7 blades into one manifold solid
    blades = (
        cq.Workplane("XY")
        .workplane(offset=hub_center_z - 3.0)
        .circle(inner_r + 1.4)
        .circle(inner_r - 0.5)
        .extrude(6.0)
    )
    for i in range(num_blades):
        angle = i * (360.0 / num_blades)
        rotated = single_blade.rotate((0.0, 0.0, 0.0), (0.0, 0.0, 1.0), angle)
        blades = blades.union(rotated)

    return blades


def build_copper_heatpipe() -> cq.Workplane:
    """Bent U-shaped cylindrical copper heatpipe routing along the heatsink."""
    pipe_radius = 3.0
    z_low = 14.0
    y_leg = 15.0
    x_start = -40.0
    x_bend = 29.0

    # Smooth U-bend path in XY plane at Z=z_low
    path = (
        cq.Workplane("XY")
        .workplane(offset=z_low)
        .moveTo(x_start, -y_leg)
        .lineTo(x_bend, -y_leg)
        .threePointArc((x_bend + y_leg, 0.0), (x_bend, y_leg))
        .lineTo(x_start, y_leg)
    )

    # Profile circle perpendicular to the start of the path (YZ plane at x_start, -y_leg, z_low)
    profile = (
        cq.Workplane("YZ")
        .workplane(offset=x_start)
        .center(-y_leg, z_low)
        .circle(pipe_radius)
    )

    pipe = profile.sweep(path)

    # Add neat hemispherical/chamfered end caps on both legs (already solid from sweep)
    return pipe


def build_m4_screw(x: float, y: float) -> cq.Workplane:
    """M4 socket-head cap screw positioned at corner mounting hole (x, y)."""
    shank_r = 1.9
    shank_z = 2.0
    shank_h = HOUSING_HGT - shank_z  # runs from Z=2 to Z=60

    head_r = 3.6
    head_h = 4.6  # Z = 60 .. 64.6 (total assembly height ~64.6 mm)
    hex_af = 3.0
    hex_depth = 2.4

    shank = (
        cq.Workplane("XY")
        .workplane(offset=shank_z)
        .center(x, y)
        .circle(shank_r)
        .extrude(shank_h)
    )
    head = (
        cq.Workplane("XY")
        .workplane(offset=HOUSING_HGT)
        .center(x, y)
        .circle(head_r)
        .extrude(head_h)
        .edges(">Z")
        .chamfer(0.4)
    )
    screw = shank.union(head)

    # Hex socket recess (polygon circumradius = across_flats / sqrt(3))
    hex_circum_d = 2.0 * (hex_af / math.sqrt(3.0))
    hex_cut = (
        cq.Workplane("XY")
        .workplane(offset=HOUSING_HGT + head_h - hex_depth)
        .center(x, y)
        .polygon(6, hex_circum_d)
        .extrude(hex_depth + 1.0)
    )
    screw = screw.cut(hex_cut)
    return screw


def _set_label_name(label, name: str) -> None:
    TDataStd_Name.Set_s(label, TCollection_ExtendedString(name))


def export_xcaf_step(out_path: Path) -> None:
    """Build and write a 3-level XCAF STEP assembly with exact names & sRGB colors."""
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    app.NewDocument(TCollection_ExtendedString("MDTV-XCAF"), doc)

    shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    color_tool = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    identity = TopLoc_Location()

    def make_assembly(name: str):
        lbl = shape_tool.NewShape()
        _set_label_name(lbl, name)
        return lbl

    def add_part(parent_assy, name: str, wp: cq.Workplane, hex_color: str) -> None:
        shape = wp.val().wrapped
        part_lbl = shape_tool.AddShape(shape, False)
        _set_label_name(part_lbl, name)
        qcol = hex_to_quantity_color(hex_color)
        color_tool.SetColor(part_lbl, qcol, XCAFDoc_ColorSurf)
        color_tool.SetColor(part_lbl, qcol, XCAFDoc_ColorGen)
        inst_lbl = shape_tool.AddComponent(parent_assy, part_lbl, identity)
        _set_label_name(inst_lbl, name)

    def add_subassy(parent_assy, sub_assy, name: str) -> None:
        inst_lbl = shape_tool.AddComponent(parent_assy, sub_assy, identity)
        _set_label_name(inst_lbl, name)

    # Root assembly
    root = make_assembly("Thermal_Module_Assy")

    # Level 1 part: Outer_Housing
    add_part(root, "Outer_Housing", build_outer_housing(), "#9BA4B5")

    # Level 1 sub-assembly: Cooling_SubAssy
    cooling = make_assembly("Cooling_SubAssy")
    add_part(cooling, "Heatsink_Base_Fins", build_heatsink(), "#3B82F6")

    # Level 2 sub-sub-assembly: Fan_Rotor_SubAssy
    fan_rotor = make_assembly("Fan_Rotor_SubAssy")
    add_part(fan_rotor, "Fan_Hub", build_fan_hub(), "#374151")
    add_part(fan_rotor, "Fan_Blades", build_fan_blades(), "#F97316")
    add_subassy(cooling, fan_rotor, "Fan_Rotor_SubAssy")

    add_part(cooling, "Copper_Heatpipe", build_copper_heatpipe(), "#B87333")
    add_subassy(root, cooling, "Cooling_SubAssy")

    # Level 1 sub-assembly: Fasteners_SubAssy
    fasteners = make_assembly("Fasteners_SubAssy")
    for idx, (mx, my) in enumerate(MOUNT_POSITIONS, start=1):
        add_part(fasteners, f"M4_Screw_{idx}", build_m4_screw(mx, my), "#D1D5DB")
    add_subassy(root, fasteners, "Fasteners_SubAssy")

    shape_tool.UpdateAssemblies()

    writer = STEPCAFControl_Writer()
    writer.SetNameMode(True)
    writer.SetColorMode(True)
    writer.SetLayerMode(True)
    if not writer.Transfer(doc, STEPControl_AsIs):
        raise RuntimeError("STEPCAFControl_Writer.Transfer failed")
    status = writer.Write(str(out_path))
    if int(status) != 1:
        raise RuntimeError(f"STEPCAFControl_Writer.Write failed with status {status}")


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    out_path = repo_root / "sample_assembly.stp"

    print("Building Thermal_Module_Assy (~120x90x65 mm) via OCP XCAF...")
    export_xcaf_step(out_path)

    size_bytes = out_path.stat().st_size
    print(f"Saved: {out_path} ({size_bytes:,} bytes)")


if __name__ == "__main__":
    main()
