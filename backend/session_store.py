from __future__ import annotations

import threading
import uuid
from dataclasses import dataclass, field
from typing import Any, Optional

from backend.models import BoundingBoxDTO, TreeNodeDTO


@dataclass
class LoadedPart:
    part_id: str
    node_id: str
    name: str
    hierarchy_path: str
    level: int
    color: str
    shape: Any  # OCP.TopoDS.TopoDS_Shape
    faces: list[Any]  # list[OCP.TopoDS.TopoDS_Face]
    bbox: BoundingBoxDTO
    volume_mm3: float
    surface_area_mm2: float
    triangle_count: int
    face_count: int


@dataclass
class LoadedModel:
    model_id: str
    filename: str
    assembly_bbox: BoundingBoxDTO
    tree: list[TreeNodeDTO]
    parts: dict[str, LoadedPart] = field(default_factory=dict)
    part_order: list[str] = field(default_factory=list)


class SessionStore:
    """Thread-safe in-memory store for loaded STEP models."""

    def __init__(self, max_models: int = 8) -> None:
        self._lock = threading.RLock()
        self._models: dict[str, LoadedModel] = {}
        self._order: list[str] = []
        self._max_models = max_models

    def create_id(self) -> str:
        return uuid.uuid4().hex[:12]

    def put(self, model: LoadedModel) -> None:
        with self._lock:
            if model.model_id in self._models:
                self._order.remove(model.model_id)
            self._models[model.model_id] = model
            self._order.append(model.model_id)
            while len(self._order) > self._max_models:
                evict_id = self._order.pop(0)
                self._models.pop(evict_id, None)

    def get(self, model_id: str) -> Optional[LoadedModel]:
        with self._lock:
            return self._models.get(model_id)

    def delete(self, model_id: str) -> bool:
        with self._lock:
            if model_id in self._models:
                self._models.pop(model_id)
                self._order.remove(model_id)
                return True
            return False


store = SessionStore()
