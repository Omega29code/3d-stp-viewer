from __future__ import annotations

import shutil
import sys
import tempfile
from pathlib import Path
from typing import Optional
from urllib.parse import quote

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from backend.exporters import export_bom_excel, export_modified_step
from backend.geometry_ops import compute_face_distance, compute_face_normal
from backend.models import (
    ExportBOMRequest,
    ExportSTEPRequest,
    FaceNormalRequest,
    FaceNormalResponse,
    LocalFileItemDTO,
    LocalFilesResponse,
    MeasureFacesRequest,
    MeasureFacesResponse,
    ModelLoadResponse,
)
from backend.session_store import LoadedModel, store
from backend.step_engine import parse_step_file

IS_FROZEN = getattr(sys, "frozen", False)
BUNDLE_ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
WORKSPACE_ROOT = Path(sys.executable).resolve().parent if IS_FROZEN else Path(__file__).resolve().parent.parent
FRONTEND_DIST = BUNDLE_ROOT / "frontend" / "dist"
BUNDLED_SAMPLE = BUNDLE_ROOT / "sample_assembly.stp"
ALLOWED_STEP_SUFFIXES = {".stp", ".step"}

app = FastAPI(title="Local 3D STEP CAD Viewer API (CEI CED RF v0.8)", version="0.8.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_model_or_404(model_id: str) -> LoadedModel:
    model = store.get(model_id)
    if model is None:
        raise HTTPException(status_code=404, detail=f"Model '{model_id}' not found.")
    return model


def _list_workspace_step_files() -> list[Path]:
    files: list[Path] = []
    seen_names: set[str] = set()
    for entry in WORKSPACE_ROOT.iterdir():
        if entry.is_file() and entry.suffix.lower() in ALLOWED_STEP_SUFFIXES:
            files.append(entry)
            seen_names.add(entry.name.lower())
    if BUNDLED_SAMPLE.is_file() and BUNDLED_SAMPLE.name.lower() not in seen_names:
        files.append(BUNDLED_SAMPLE)
    files.sort(key=lambda p: p.name.lower())
    return files


def _resolve_safe_local_step(filename: str) -> Path:
    if not filename or Path(filename).name != filename:
        raise HTTPException(status_code=400, detail="Invalid filename.")
    if Path(filename).suffix.lower() not in ALLOWED_STEP_SUFFIXES:
        raise HTTPException(status_code=400, detail="Only .stp and .step files are allowed.")
    candidate = (WORKSPACE_ROOT / filename).resolve()
    if candidate.parent != WORKSPACE_ROOT.resolve():
        raise HTTPException(status_code=400, detail="Access outside workspace root is forbidden.")
    if candidate.is_file():
        return candidate
    if filename.lower() == BUNDLED_SAMPLE.name.lower() and BUNDLED_SAMPLE.is_file():
        return BUNDLED_SAMPLE
    raise HTTPException(status_code=404, detail=f"File '{filename}' not found.")


def _attachment_headers(filename: str) -> dict[str, str]:
    safe_ascii = "".join(ch if 32 <= ord(ch) < 127 and ch not in '"\\' else "_" for ch in filename)
    encoded = quote(filename)
    return {
        "Content-Disposition": f"attachment; filename=\"{safe_ascii}\"; filename*=UTF-8''{encoded}"
    }


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/models/local-files", response_model=LocalFilesResponse)
def list_local_files() -> LocalFilesResponse:
    items = [
        LocalFileItemDTO(name=p.name, size_bytes=p.stat().st_size)
        for p in _list_workspace_step_files()
    ]
    return LocalFilesResponse(files=items)


@app.post("/api/models/load-sample", response_model=ModelLoadResponse)
def load_sample(filename: Optional[str] = Query(default=None)) -> ModelLoadResponse:
    if filename:
        target = _resolve_safe_local_step(filename)
    else:
        preferred = WORKSPACE_ROOT / "sample_assembly.stp"
        if preferred.is_file():
            target = preferred
        elif BUNDLED_SAMPLE.is_file():
            target = BUNDLED_SAMPLE
        else:
            candidates = _list_workspace_step_files()
            if not candidates:
                raise HTTPException(status_code=404, detail="No local .stp/.step files found.")
            target = candidates[0]

    model_id = store.create_id()
    try:
        loaded_model, response = parse_step_file(target, model_id, target.name)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to parse STEP file: {exc}") from exc

    store.put(loaded_model)
    return response


@app.post("/api/models/upload", response_model=ModelLoadResponse)
def upload_model(file: UploadFile = File(...)) -> ModelLoadResponse:
    original_name = Path(file.filename or "upload.stp").name
    suffix = Path(original_name).suffix.lower()
    if suffix not in ALLOWED_STEP_SUFFIXES:
        raise HTTPException(status_code=400, detail="Only .stp and .step files are supported.")

    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        shutil.copyfileobj(file.file, tmp)

    model_id = store.create_id()
    try:
        loaded_model, response = parse_step_file(tmp_path, model_id, original_name)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to parse uploaded STEP file: {exc}") from exc
    finally:
        tmp_path.unlink(missing_ok=True)

    store.put(loaded_model)
    return response


@app.post("/api/models/{model_id}/measure/faces", response_model=MeasureFacesResponse)
def measure_faces(model_id: str, payload: MeasureFacesRequest) -> MeasureFacesResponse:
    model = _get_model_or_404(model_id)

    part_a = model.parts.get(payload.face_a.part_id)
    part_b = model.parts.get(payload.face_b.part_id)
    if part_a is None or part_b is None:
        raise HTTPException(status_code=404, detail="Part ID not found in model.")

    if payload.face_a.face_id >= len(part_a.faces) or payload.face_b.face_id >= len(part_b.faces):
        raise HTTPException(status_code=400, detail="Face ID out of range.")

    try:
        return compute_face_distance(
            face_a=part_a.faces[payload.face_a.face_id],
            transform_a=payload.face_a.transform,
            pivot_a=part_a.bbox.center,
            face_b=part_b.faces[payload.face_b.face_id],
            transform_b=payload.face_b.transform,
            pivot_b=part_b.bbox.center,
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Measurement failed: {exc}") from exc


@app.post("/api/models/{model_id}/face-normal", response_model=FaceNormalResponse)
def get_face_normal(model_id: str, payload: FaceNormalRequest) -> FaceNormalResponse:
    model = _get_model_or_404(model_id)

    part = model.parts.get(payload.part_id)
    if part is None:
        raise HTTPException(status_code=404, detail="Part ID not found in model.")
    if payload.face_id >= len(part.faces):
        raise HTTPException(status_code=400, detail="Face ID out of range.")

    try:
        return compute_face_normal(
            face=part.faces[payload.face_id],
            transform=payload.transform,
            pivot_center=part.bbox.center,
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Normal calculation failed: {exc}") from exc


@app.post("/api/models/{model_id}/export/bom")
def export_bom(model_id: str, payload: ExportBOMRequest) -> Response:
    model = _get_model_or_404(model_id)
    try:
        data = export_bom_excel(model, payload.overrides)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"BOM export failed: {exc}") from exc

    stem = Path(model.filename).stem
    out_name = f"{stem}_BOM.xlsx"
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=_attachment_headers(out_name),
    )


@app.post("/api/models/{model_id}/export/step")
def export_step(model_id: str, payload: ExportSTEPRequest) -> Response:
    model = _get_model_or_404(model_id)
    try:
        data = export_modified_step(model, payload.overrides, include_hidden=payload.include_hidden)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"STEP export failed: {exc}") from exc

    stem = Path(model.filename).stem
    out_name = f"{stem}_modified.stp"
    return Response(
        content=data,
        media_type="application/step",
        headers=_attachment_headers(out_name),
    )


# Static SPA serving for production build (frontend/dist)
_assets_dir = FRONTEND_DIST / "assets"
if _assets_dir.is_dir():
    app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="assets")


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(status_code=404, detail="API endpoint not found.")

    if FRONTEND_DIST.is_dir():
        candidate = (FRONTEND_DIST / full_path).resolve()
        if full_path and candidate.is_file() and str(candidate).startswith(str(FRONTEND_DIST.resolve())):
            return FileResponse(str(candidate))
        index_file = FRONTEND_DIST / "index.html"
        if index_file.is_file():
            return FileResponse(str(index_file))

    raise HTTPException(status_code=404, detail="Frontend build not found.")
