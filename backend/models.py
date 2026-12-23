from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


class TransformDTO(BaseModel):
    dx: float = 0.0
    dy: float = 0.0
    dz: float = 0.0
    rx: float = 0.0  # degrees
    ry: float = 0.0  # degrees
    rz: float = 0.0  # degrees


class BoundingBoxDTO(BaseModel):
    min: list[float] = Field(..., min_length=3, max_length=3)
    max: list[float] = Field(..., min_length=3, max_length=3)
    size: list[float] = Field(..., min_length=3, max_length=3)
    center: list[float] = Field(..., min_length=3, max_length=3)


class TreeNodeDTO(BaseModel):
    id: str
    name: str
    node_type: Literal["assembly", "part"]
    part_id: Optional[str] = None
    color: str = "#9BA4B5"
    visible: bool = True
    children: list[TreeNodeDTO] = Field(default_factory=list)


TreeNodeDTO.model_rebuild()


class PartMeshDTO(BaseModel):
    part_id: str
    node_id: str
    name: str
    hierarchy_path: str
    color: str = "#9BA4B5"
    positions_b64: str
    normals_b64: str
    indices_b64: str
    face_ids_b64: str
    edge_positions_b64: str
    triangle_count: int
    face_count: int
    bbox: BoundingBoxDTO
    volume_mm3: float
    surface_area_mm2: float


class ModelLoadResponse(BaseModel):
    model_id: str
    filename: str
    load_time_ms: float
    total_triangles: int
    assembly_bbox: BoundingBoxDTO
    tree: list[TreeNodeDTO]
    parts: list[PartMeshDTO]


class LocalFileItemDTO(BaseModel):
    name: str
    size_bytes: int


class LocalFilesResponse(BaseModel):
    files: list[LocalFileItemDTO]


class FaceSelectionDTO(BaseModel):
    part_id: str
    face_id: int = Field(..., ge=0)
    transform: TransformDTO = Field(default_factory=TransformDTO)


class MeasureFacesRequest(BaseModel):
    face_a: FaceSelectionDTO
    face_b: FaceSelectionDTO


class DeltaDTO(BaseModel):
    dx: float
    dy: float
    dz: float


class MeasureFacesResponse(BaseModel):
    distance_mm: float
    delta: DeltaDTO
    point1: list[float] = Field(..., min_length=3, max_length=3)
    point2: list[float] = Field(..., min_length=3, max_length=3)


class FaceNormalRequest(BaseModel):
    part_id: str
    face_id: int = Field(..., ge=0)
    transform: TransformDTO = Field(default_factory=TransformDTO)


class FaceNormalResponse(BaseModel):
    normal: list[float] = Field(..., min_length=3, max_length=3)
    center: list[float] = Field(..., min_length=3, max_length=3)


class PartOverrideDTO(BaseModel):
    part_id: str
    visible: bool = True
    color: Optional[str] = None
    transform: TransformDTO = Field(default_factory=TransformDTO)


class ExportBOMRequest(BaseModel):
    overrides: list[PartOverrideDTO] = Field(default_factory=list)


class ExportSTEPRequest(BaseModel):
    overrides: list[PartOverrideDTO] = Field(default_factory=list)
    include_hidden: bool = False
