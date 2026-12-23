from __future__ import annotations

import base64
import io
import math
import sys
import tempfile
from pathlib import Path

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
if str(WORKSPACE_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKSPACE_ROOT))

import numpy as np
import openpyxl
import pytest
from fastapi.testclient import TestClient

from backend.main import app
from backend.step_engine import parse_step_file

SAMPLE_STP = WORKSPACE_ROOT / "sample_assembly.stp"
VENOM_STP = WORKSPACE_ROOT / "venom_773_ant_assy_SPD1120.stp"

EXPECTED_BOM_HEADERS = [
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


@pytest.fixture(scope="module")
def client() -> TestClient:
    return TestClient(app)


@pytest.fixture(scope="module")
def sample_model_data(client: TestClient) -> dict:
    resp = client.post("/api/models/load-sample")
    assert resp.status_code == 200, resp.text
    return resp.json()


def _tree_max_depth(nodes: list[dict], current: int = 1) -> int:
    if not nodes:
        return current - 1
    best = current
    for node in nodes:
        children = node.get("children") or []
        if children:
            best = max(best, _tree_max_depth(children, current + 1))
    return best


def _decode_b64_array(b64_str: str, dtype: np.dtype) -> np.ndarray:
    raw = base64.b64decode(b64_str)
    return np.frombuffer(raw, dtype=dtype)


def test_health_and_local_files(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok"}

    local_files = client.get("/api/models/local-files")
    assert local_files.status_code == 200
    names = {item["name"] for item in local_files.json()["files"]}
    assert "sample_assembly.stp" in names
    assert "venom_773_ant_assy_SPD1120.stp" in names


def test_load_sample_assembly_properties(sample_model_data: dict) -> None:
    data = sample_model_data
    assert data["model_id"]
    assert data["filename"] == "sample_assembly.stp"
    assert data["load_time_ms"] >= 0
    assert data["total_triangles"] > 0

    # Hierarchy depth >= 3
    depth = _tree_max_depth(data["tree"])
    assert depth >= 3, f"Expected hierarchy depth >= 3, got {depth}"

    parts = data["parts"]
    assert len(parts) >= 5, f"Expected multiple parts in sample_assembly.stp, got {len(parts)}"

    # Distinct RGB colors preserved
    distinct_colors = {p["color"].upper() for p in parts}
    assert len(distinct_colors) >= 4, f"Expected distinct RGB colors, got {distinct_colors}"

    # Assembly bbox positive
    abbox = data["assembly_bbox"]
    assert all(s > 0 for s in abbox["size"]), f"Invalid assembly bbox size: {abbox['size']}"

    total_edges = 0
    for part in parts:
        assert part["triangle_count"] > 0
        assert part["face_count"] > 0
        assert part["volume_mm3"] > 0
        assert part["surface_area_mm2"] > 0
        assert all(s > 0 for s in part["bbox"]["size"])

        positions = _decode_b64_array(part["positions_b64"], np.dtype("<f4"))
        normals = _decode_b64_array(part["normals_b64"], np.dtype("<f4"))
        indices = _decode_b64_array(part["indices_b64"], np.dtype("<u4"))
        face_ids = _decode_b64_array(part["face_ids_b64"], np.dtype("<i4"))
        edges = _decode_b64_array(part["edge_positions_b64"], np.dtype("<f4"))

        assert len(positions) > 0 and len(positions) % 3 == 0
        assert len(normals) == len(positions)
        assert len(indices) == part["triangle_count"] * 3
        assert len(face_ids) == part["triangle_count"]
        assert len(edges) > 0 and len(edges) % 6 == 0
        total_edges += len(edges) // 6

    assert total_edges > 0


def test_load_venom_step_and_security_guard(client: TestClient) -> None:
    assert VENOM_STP.is_file(), "venom_773_ant_assy_SPD1120.stp must exist"

    # Path traversal guard
    bad = client.post("/api/models/load-sample", params={"filename": "../venom_773_ant_assy_SPD1120.stp"})
    assert bad.status_code == 400

    resp = client.post("/api/models/load-sample", params={"filename": "venom_773_ant_assy_SPD1120.stp"})
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["filename"] == "venom_773_ant_assy_SPD1120.stp"
    assert len(data["parts"]) > 0
    assert data["total_triangles"] > 0
    assert all(s > 0 for s in data["assembly_bbox"]["size"])

    total_edge_floats = sum(
        len(_decode_b64_array(p["edge_positions_b64"], np.dtype("<f4")))
        for p in data["parts"]
    )
    assert total_edge_floats > 0


def test_upload_step_file(client: TestClient) -> None:
    with SAMPLE_STP.open("rb") as f:
        resp = client.post(
            "/api/models/upload",
            files={"file": ("uploaded_sample.stp", f, "application/step")},
        )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["filename"] == "uploaded_sample.stp"
    assert len(data["parts"]) > 0
    assert data["total_triangles"] > 0


def test_measure_faces(client: TestClient, sample_model_data: dict) -> None:
    model_id = sample_model_data["model_id"]
    parts = sample_model_data["parts"]
    part_a = parts[0]
    part_b = parts[1] if len(parts) > 1 else parts[0]

    payload = {
        "face_a": {
            "part_id": part_a["part_id"],
            "face_id": 0,
            "transform": {"dx": 0.0, "dy": 0.0, "dz": 0.0, "rx": 0.0, "ry": 0.0, "rz": 0.0},
        },
        "face_b": {
            "part_id": part_b["part_id"],
            "face_id": 0,
            "transform": {"dx": 0.0, "dy": 0.0, "dz": 0.0, "rx": 0.0, "ry": 0.0, "rz": 0.0},
        },
    }
    resp = client.post(f"/api/models/{model_id}/measure/faces", json=payload)
    assert resp.status_code == 200, resp.text
    res = resp.json()

    assert res["distance_mm"] >= 0.0
    p1 = res["point1"]
    p2 = res["point2"]
    delta = res["delta"]
    assert len(p1) == 3 and len(p2) == 3

    assert math.isclose(delta["dx"], p2[0] - p1[0], abs_tol=1e-4)
    assert math.isclose(delta["dy"], p2[1] - p1[1], abs_tol=1e-4)
    assert math.isclose(delta["dz"], p2[2] - p1[2], abs_tol=1e-4)

    euclid = math.sqrt((p2[0] - p1[0]) ** 2 + (p2[1] - p1[1]) ** 2 + (p2[2] - p1[2]) ** 2)
    assert math.isclose(res["distance_mm"], euclid, abs_tol=1e-3)


def test_face_normal(client: TestClient, sample_model_data: dict) -> None:
    model_id = sample_model_data["model_id"]
    part = sample_model_data["parts"][0]

    payload = {
        "part_id": part["part_id"],
        "face_id": 0,
        "transform": {"dx": 5.0, "dy": -3.0, "dz": 2.0, "rx": 0.0, "ry": 0.0, "rz": 45.0},
    }
    resp = client.post(f"/api/models/{model_id}/face-normal", json=payload)
    assert resp.status_code == 200, resp.text
    res = resp.json()

    normal = res["normal"]
    center = res["center"]
    assert len(normal) == 3 and len(center) == 3
    norm = math.sqrt(normal[0] ** 2 + normal[1] ** 2 + normal[2] ** 2)
    assert math.isclose(norm, 1.0, abs_tol=1e-4), f"Expected unit normal, got norm={norm}"


def test_export_bom_excel(client: TestClient, sample_model_data: dict) -> None:
    model_id = sample_model_data["model_id"]
    parts = sample_model_data["parts"]

    overrides = [
        {
            "part_id": parts[0]["part_id"],
            "visible": False,
            "color": "#FF00AA",
            "transform": {"dx": 0.0, "dy": 0.0, "dz": 0.0, "rx": 0.0, "ry": 0.0, "rz": 0.0},
        }
    ]
    resp = client.post(f"/api/models/{model_id}/export/bom", json={"overrides": overrides})
    assert resp.status_code == 200, resp.text
    assert "attachment" in resp.headers.get("content-disposition", "").lower()

    wb = openpyxl.load_workbook(io.BytesIO(resp.content))
    ws = wb.active
    headers = [ws.cell(row=1, column=col).value for col in range(1, len(EXPECTED_BOM_HEADERS) + 1)]
    assert headers == EXPECTED_BOM_HEADERS

    data_rows = [
        [ws.cell(row=r, column=c).value for c in range(1, len(EXPECTED_BOM_HEADERS) + 1)]
        for r in range(2, ws.max_row + 1)
        if any(ws.cell(row=r, column=c).value is not None for c in range(1, len(EXPECTED_BOM_HEADERS) + 1))
    ]
    assert len(data_rows) >= len(parts)


def test_export_step_hide_and_translate(client: TestClient, sample_model_data: dict) -> None:
    model_id = sample_model_data["model_id"]
    parts = sample_model_data["parts"]
    orig_count = len(parts)
    assert orig_count >= 2

    hidden_part = parts[0]
    moved_part = parts[1]
    orig_moved_min_x = moved_part["bbox"]["min"][0]
    orig_moved_max_x = moved_part["bbox"]["max"][0]

    # Hide 1 part (include_hidden=False) and translate another part by dx=20
    payload = {
        "include_hidden": False,
        "overrides": [
            {
                "part_id": hidden_part["part_id"],
                "visible": False,
                "color": hidden_part["color"],
                "transform": {"dx": 0.0, "dy": 0.0, "dz": 0.0, "rx": 0.0, "ry": 0.0, "rz": 0.0},
            },
            {
                "part_id": moved_part["part_id"],
                "visible": True,
                "color": "#00CC88",
                "transform": {"dx": 20.0, "dy": 0.0, "dz": 0.0, "rx": 0.0, "ry": 0.0, "rz": 0.0},
            },
        ],
    }

    resp = client.post(f"/api/models/{model_id}/export/step", json=payload)
    assert resp.status_code == 200, resp.text
    assert len(resp.content) > 100

    with tempfile.NamedTemporaryFile(suffix=".stp", delete=False) as tmp:
        tmp.write(resp.content)
        tmp_path = Path(tmp.name)

    try:
        _, reparsed = parse_step_file(tmp_path, "reparse_test", "exported.stp")
        assert len(reparsed.parts) == orig_count - 1, (
            f"Expected {orig_count - 1} parts after hiding 1 part, got {len(reparsed.parts)}"
        )

        # Find moved part by name in re-parsed model
        matching = [p for p in reparsed.parts if p.name == moved_part["name"]]
        assert matching, f"Translated part '{moved_part['name']}' not found in exported STEP"
        re_part = matching[0]
        assert math.isclose(re_part.bbox.min[0], orig_moved_min_x + 20.0, abs_tol=0.5), (
            f"Expected min_x ≈ {orig_moved_min_x + 20.0}, got {re_part.bbox.min[0]}"
        )
        assert math.isclose(re_part.bbox.max[0], orig_moved_max_x + 20.0, abs_tol=0.5), (
            f"Expected max_x ≈ {orig_moved_max_x + 20.0}, got {re_part.bbox.max[0]}"
        )
    finally:
        tmp_path.unlink(missing_ok=True)
