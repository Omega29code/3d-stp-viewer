from __future__ import annotations

import io
import tempfile
from collections import OrderedDict
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from OCP.IFSelect import IFSelect_RetDone
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import XCAFDoc_ColorSurf, XCAFDoc_DocumentTool

from backend.geometry_ops import apply_user_transform
from backend.models import PartOverrideDTO
from backend.session_store import LoadedModel


def _parse_hex_color(hex_str: str) -> tuple[int, int, int]:
    cleaned = hex_str.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(ch * 2 for ch in cleaned)
    if len(cleaned) != 6:
        return (155, 164, 181)
    try:
        return int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16)
    except ValueError:
        return (155, 164, 181)


def _hex_to_quantity_color(hex_str: str) -> Quantity_Color:
    r, g, b = _parse_hex_color(hex_str)
    return Quantity_Color(r / 255.0, g / 255.0, b / 255.0, Quantity_TOC_sRGB)


def export_bom_excel(model: LoadedModel, overrides: list[PartOverrideDTO]) -> bytes:
    """Generate a styled Excel BOM workbook (.xlsx) from the loaded model and overrides."""
    override_map = {ov.part_id: ov for ov in overrides}

    wb = Workbook()
    ws = wb.active
    ws.title = "BOM"

    headers = [
        "層級",
        "裝配路徑",
        "零件名稱",
        "數量",
        "體積 (mm³)",
        "表面積 (mm²)",
        "包圍盒 L×W×H (mm)",
        "RGB 色碼",
        "可見狀態",
    ]
    ws.append(headers)

    header_fill = PatternFill(start_color="1F3A5F", end_color="1F3A5F", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True, size=11)
    thin_border = Border(
        left=Side(style="thin", color="D0D7DE"),
        right=Side(style="thin", color="D0D7DE"),
        top=Side(style="thin", color="D0D7DE"),
        bottom=Side(style="thin", color="D0D7DE"),
    )

    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = thin_border
    ws.row_dimensions[1].height = 24

    # Group identical (level, hierarchy_path, name, color, visible) to aggregate quantity cleanly
    grouped: OrderedDict[tuple[int, str, str, str, bool], dict] = OrderedDict()
    for part_id in model.part_order:
        part = model.parts[part_id]
        ov = override_map.get(part_id)
        visible = ov.visible if ov is not None else True
        color = (ov.color if ov is not None and ov.color else part.color).upper()
        key = (part.level, part.hierarchy_path, part.name, color, visible)
        if key not in grouped:
            grouped[key] = {
                "level": part.level,
                "hierarchy_path": part.hierarchy_path,
                "name": part.name,
                "qty": 0,
                "volume_mm3": part.volume_mm3,
                "surface_area_mm2": part.surface_area_mm2,
                "bbox_str": f"{part.bbox.size[0]:.2f} × {part.bbox.size[1]:.2f} × {part.bbox.size[2]:.2f}",
                "color": color,
                "visible": visible,
            }
        grouped[key]["qty"] += 1

    alt_fill = PatternFill(start_color="F5F8FA", end_color="F5F8FA", fill_type="solid")
    for row_idx, item in enumerate(grouped.values(), start=2):
        vis_label = "顯示" if item["visible"] else "隱藏"
        row_values = [
            item["level"],
            item["hierarchy_path"],
            item["name"],
            item["qty"],
            round(item["volume_mm3"], 3),
            round(item["surface_area_mm2"], 3),
            item["bbox_str"],
            item["color"],
            vis_label,
        ]
        ws.append(row_values)

        is_alt = row_idx % 2 == 1
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=row_idx, column=col_idx)
            cell.border = thin_border
            if is_alt and col_idx != 8:
                cell.fill = alt_fill
            if col_idx in (1, 4, 7, 8, 9):
                cell.alignment = Alignment(horizontal="center", vertical="center")
            elif col_idx in (5, 6):
                cell.alignment = Alignment(horizontal="right", vertical="center")
                cell.number_format = "#,##0.000"
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center")

        # Color swatch preview cell
        r, g, b = _parse_hex_color(item["color"])
        hex_no_hash = f"{r:02X}{g:02X}{b:02X}"
        lum = 0.299 * r + 0.587 * g + 0.114 * b
        swatch_cell = ws.cell(row=row_idx, column=8)
        swatch_cell.fill = PatternFill(start_color=hex_no_hash, end_color=hex_no_hash, fill_type="solid")
        swatch_cell.font = Font(color="000000" if lum > 150 else "FFFFFF", bold=True)

    # Auto-fit column widths
    min_widths = [8, 34, 24, 8, 16, 16, 26, 14, 10]
    for col_idx, min_w in enumerate(min_widths, start=1):
        max_len = min_w
        for row in ws.iter_rows(min_col=col_idx, max_col=col_idx, values_only=True):
            if row[0] is not None:
                text_len = len(str(row[0]))
                if text_len + 4 > max_len:
                    max_len = min(60, text_len + 4)
        ws.column_dimensions[get_column_letter(col_idx)].width = max_len

    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(headers))}{ws.max_row}"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def export_modified_step(
    model: LoadedModel,
    overrides: list[PartOverrideDTO],
    include_hidden: bool = False,
) -> bytes:
    """Export an updated STEP file with user transforms, color overrides, and visibility filtering."""
    override_map = {ov.part_id: ov for ov in overrides}

    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    app.NewDocument(TCollection_ExtendedString("MDTV-XCAF"), doc)

    shape_tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    color_tool = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())

    assy_label = shape_tool.NewShape()
    TDataStd_Name.Set_s(assy_label, TCollection_ExtendedString(Path(model.filename).stem))

    exported_count = 0
    for part_id in model.part_order:
        part = model.parts[part_id]
        ov = override_map.get(part_id)
        visible = ov.visible if ov is not None else True
        if not visible and not include_hidden:
            continue

        shape = part.shape
        if ov is not None:
            shape = apply_user_transform(shape, ov.transform, part.bbox.center)

        part_label = shape_tool.AddShape(shape, False)
        TDataStd_Name.Set_s(part_label, TCollection_ExtendedString(part.name))

        color_hex = ov.color if (ov is not None and ov.color) else part.color
        if color_hex:
            color_tool.SetColor(part_label, _hex_to_quantity_color(color_hex), XCAFDoc_ColorSurf)

        shape_tool.AddComponent(assy_label, part_label, TopLoc_Location())
        exported_count += 1

    if exported_count == 0:
        raise ValueError("No visible parts available to export.")

    shape_tool.UpdateAssemblies()

    writer = STEPCAFControl_Writer()
    writer.SetColorMode(True)
    writer.SetNameMode(True)
    writer.SetLayerMode(True)

    if not writer.Transfer(doc, STEPControl_AsIs):
        raise RuntimeError("Failed to transfer assembly document to STEP writer.")

    with tempfile.NamedTemporaryFile(suffix=".stp", delete=False) as tmp:
        tmp_path = Path(tmp.name)

    try:
        status = writer.Write(str(tmp_path))
        if status != IFSelect_RetDone:
            raise RuntimeError("STEP writer failed to write output file.")
        return tmp_path.read_bytes()
    finally:
        tmp_path.unlink(missing_ok=True)
