import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkHealth,
  exportBomExcel,
  exportModifiedStep,
  fetchFaceNormal,
  listLocalFiles,
  loadSampleModel,
  measureFaces,
  triggerBlobDownload,
  uploadModelFile,
} from './api/cadApi';
import { AxisGizmo } from './components/AxisGizmo';
import { ContextMenu } from './components/ContextMenu';
import { ExportStpModal } from './components/ExportStpModal';
import { MarkupOverlay } from './components/MarkupOverlay';
import { ModelTreePanel } from './components/ModelTreePanel';
import { PropertiesPanel } from './components/PropertiesPanel';
import { RibbonToolbar } from './components/RibbonToolbar';
import { StatusBar } from './components/StatusBar';
import { CadViewportEngine } from './three/CadViewportEngine';
import {
  ZERO_TRANSFORM,
  type ContextMenuState,
  type DisplayMode,
  type GizmoMode,
  type LocalFileInfo,
  type MarkupItem,
  type MeasurementItem,
  type ModelLoadResponse,
  type MouseMode,
  type PartOverride,
  type PartTransform,
  type PartVisualState,
  type RibbonTab,
  type SectionState,
  type SelectedFace,
  type ToolMode,
  type Vec3,
  type ViewPreset,
} from './types/cad';

const INITIAL_SECTION: SectionState = {
  enabled: false,
  planeType: 'XY',
  position: 0,
  minPos: -100,
  maxPos: 100,
  flipped: false,
  showContour: true,
  showCap: true,
};

function getSectionRange(model: ModelLoadResponse, planeType: SectionState['planeType']): [number, number, number] {
  const { min, max, center } = model.assembly_bbox;
  if (planeType === 'XY') return [min[2], max[2], center[2]];
  if (planeType === 'YZ') return [min[0], max[0], center[0]];
  if (planeType === 'ZX') return [min[1], max[1], center[1]];
  const maxSpan = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 50);
  return [-maxSpan, maxSpan, 0];
}

export default function App() {
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CadViewportEngine | null>(null);

  const [backendOnline, setBackendOnline] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadingText, setLoadingText] = useState('載入中...');
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [model, setModel] = useState<ModelLoadResponse | null>(null);
  const [localFiles, setLocalFiles] = useState<LocalFileInfo[]>([]);
  const [visualStates, setVisualStates] = useState<Record<string, PartVisualState>>({});
  const [selectedPartIds, setSelectedPartIds] = useState<string[]>([]);
  const [selectedFace, setSelectedFace] = useState<SelectedFace | null>(null);

  const [activeTab, setActiveTab] = useState<RibbonTab>('home');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('shaded_edges');
  const [mouseMode, setMouseMode] = useState<MouseMode>('select');
  const [toolMode, setToolMode] = useState<ToolMode>('none');
  const [section, setSection] = useState<SectionState>(INITIAL_SECTION);
  const [gizmoEnabled, setGizmoEnabled] = useState(false);
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('translate');
  const [explodePercent, setExplodePercent] = useState(0);
  const [propertiesOpen, setPropertiesOpen] = useState(true);

  const [measurements, setMeasurements] = useState<MeasurementItem[]>([]);
  const [pendingPoint, setPendingPoint] = useState<Vec3 | null>(null);
  const [pendingFace, setPendingFace] = useState<SelectedFace | null>(null);

  const [markups, setMarkups] = useState<MarkupItem[]>([]);
  const [pendingMarkupDraft, setPendingMarkupDraft] = useState<{
    partId: string | null;
    partName: string;
    position: Vec3;
    normal: Vec3;
  } | null>(null);
  const [markupDraftText, setMarkupDraftText] = useState('');

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [exportStpOpen, setExportStpOpen] = useState(false);
  const [exportingStp, setExportingStp] = useState(false);
  const [cameraQuat, setCameraQuat] = useState<[number, number, number, number]>([0, 0, 0, 1]);
  const [, setProjectionTick] = useState(0);

  // Refs for latest values inside engine callbacks
  const modelRef = useRef<ModelLoadResponse | null>(null);
  const visualStatesRef = useRef<Record<string, PartVisualState>>({});
  const toolModeRef = useRef<ToolMode>('none');
  const pendingPointRef = useRef<Vec3 | null>(null);
  const pendingFaceRef = useRef<SelectedFace | null>(null);
  const selectedPartIdsRef = useRef<string[]>([]);

  modelRef.current = model;
  visualStatesRef.current = visualStates;
  toolModeRef.current = toolMode;
  pendingPointRef.current = pendingPoint;
  pendingFaceRef.current = pendingFace;
  selectedPartIdsRef.current = selectedPartIds;

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshLocalFiles = useCallback(async () => {
    try {
      const files = await listLocalFiles();
      setLocalFiles(files);
    } catch {
      // ignore quietly
    }
  }, []);

  const buildOverrides = useCallback((): PartOverride[] => {
    const m = modelRef.current;
    if (!m) return [];
    const vs = visualStatesRef.current;
    return m.parts.map((p) => {
      const st = vs[p.part_id];
      return {
        part_id: p.part_id,
        visible: st?.visible ?? true,
        color: st?.color || p.color || '#94a3b8',
        transform: st?.transform || { ...ZERO_TRANSFORM },
      };
    });
  }, []);

  const applyLoadedModel = useCallback((data: ModelLoadResponse) => {
    const initStates: Record<string, PartVisualState> = {};
    for (const p of data.parts) {
      const col = p.color || '#94a3b8';
      initStates[p.part_id] = {
        visible: true,
        color: col,
        originalColor: col,
        transparency: 0,
        transform: { ...ZERO_TRANSFORM },
      };
    }

    const [minPos, maxPos, midPos] = getSectionRange(data, 'XY');
    const nextSection: SectionState = {
      ...INITIAL_SECTION,
      planeType: 'XY',
      minPos,
      maxPos,
      position: midPos,
    };

    setModel(data);
    setVisualStates(initStates);
    setSelectedPartIds([]);
    setSelectedFace(null);
    setMeasurements([]);
    setPendingPoint(null);
    setPendingFace(null);
    setMarkups([]);
    setExplodePercent(0);
    setGizmoEnabled(false);
    setToolMode('none');
    setSection(nextSection);

    if (engineRef.current) {
      engineRef.current.loadModel(data);
      engineRef.current.setSection(nextSection);
      engineRef.current.applyVisualStates(initStates, []);
      engineRef.current.setTransformGizmo(false, 'translate', null);
      engineRef.current.setExplodeFactor(0);
      engineRef.current.syncMeasurements([], null);
    }
  }, []);

  const handleLoadSample = useCallback(
    async (filename?: string) => {
      setLoading(true);
      setLoadingText(filename ? `正在解析 ${filename}...` : '正在載入預設組裝模型...');
      try {
        const data = await loadSampleModel(filename);
        applyLoadedModel(data);
        setBackendOnline(true);
        showToast(`已載入 ${data.filename}（${Math.round(data.load_time_ms)} ms）`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '載入模型失敗';
        showToast(msg, true);
      } finally {
        setLoading(false);
      }
    },
    [applyLoadedModel, showToast]
  );

  const handleUploadFile = useCallback(
    async (file: File) => {
      setLoading(true);
      setLoadingText(`正在上傳並解析 ${file.name}...`);
      try {
        const data = await uploadModelFile(file);
        applyLoadedModel(data);
        showToast(`已載入 ${data.filename}（${Math.round(data.load_time_ms)} ms）`);
        refreshLocalFiles();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '上傳 STEP 檔案失敗';
        showToast(msg, true);
      } finally {
        setLoading(false);
      }
    },
    [applyLoadedModel, showToast, refreshLocalFiles]
  );

  // Initialize Three.js Engine
  useEffect(() => {
    const host = viewportHostRef.current;
    if (!host) return;

    const engine = new CadViewportEngine(host, {
      onPick: async (partId, ctrlKey, face, worldPoint, worldNormal) => {
        const mode = toolModeRef.current;
        const m = modelRef.current;

        if (mode === 'measure_point') {
          if (!worldPoint) return;
          const prev = pendingPointRef.current;
          if (!prev) {
            setPendingPoint(worldPoint);
            showToast('請再點選第二個量測點');
          } else {
            const dx = worldPoint[0] - prev[0];
            const dy = worldPoint[1] - prev[1];
            const dz = worldPoint[2] - prev[2];
            const dist = Math.hypot(dx, dy, dz);
            setMeasurements((list) => [
              ...list,
              {
                id: `m_${Date.now()}`,
                kind: 'point',
                p1: prev,
                p2: worldPoint,
                distance: dist,
                dx,
                dy,
                dz,
              },
            ]);
            setPendingPoint(null);
            showToast(`量測距離：${dist.toFixed(2)} mm`);
          }
          return;
        }

        if (mode === 'measure_face') {
          if (!face || !m) {
            showToast('請點選零件表面以進行面到面距離量測', true);
            return;
          }
          const prevFace = pendingFaceRef.current;
          if (!prevFace) {
            setPendingFace(face);
            setPendingPoint(null);
            setSelectedFace(face);
            showToast('已選取第一面，請點選第二面');
          } else {
            try {
              const tA = visualStatesRef.current[prevFace.part_id]?.transform || ZERO_TRANSFORM;
              const tB = visualStatesRef.current[face.part_id]?.transform || ZERO_TRANSFORM;
              const res = await measureFaces(
                m.model_id,
                { part_id: prevFace.part_id, face_id: prevFace.face_id, transform: tA },
                { part_id: face.part_id, face_id: face.face_id, transform: tB }
              );
              setMeasurements((list) => [
                ...list,
                {
                  id: `mf_${Date.now()}`,
                  kind: 'face',
                  p1: res.point1,
                  p2: res.point2,
                  distance: res.distance_mm,
                  dx: res.delta.dx,
                  dy: res.delta.dy,
                  dz: res.delta.dz,
                  faceA: { part_id: prevFace.part_id, face_id: prevFace.face_id },
                  faceB: { part_id: face.part_id, face_id: face.face_id },
                },
              ]);
              setPendingFace(null);
              setPendingPoint(null);
              showToast(`面到面最小距離：${res.distance_mm.toFixed(2)} mm`);
            } catch (err) {
              const msg = err instanceof Error ? err.message : '面到面量測失敗';
              showToast(msg, true);
              setPendingFace(null);
              setPendingPoint(null);
            }
          }
          return;
        }

        if (mode === 'markup') {
          if (!worldPoint) return;
          const partName =
            m?.parts.find((p) => p.part_id === partId)?.name || '空間位置';
          setMarkupDraftText('');
          setPendingMarkupDraft({
            partId,
            partName,
            position: worldPoint,
            normal: worldNormal || [0, 0, 1],
          });
          return;
        }

        // Standard selection mode
        if (!partId) {
          if (!ctrlKey) {
            setSelectedPartIds([]);
            setSelectedFace(null);
          }
          return;
        }

        setSelectedFace(face);
        setSelectedPartIds((prev) => {
          if (ctrlKey) {
            return prev.includes(partId) ? prev.filter((id) => id !== partId) : [...prev, partId];
          }
          return [partId];
        });
      },
      onContextMenu: (clientX, clientY, partId) => {
        const m = modelRef.current;
        if (!partId || !m) return;
        const currSel = selectedPartIdsRef.current;
        const targets = currSel.includes(partId) ? currSel : [partId];
        if (!currSel.includes(partId)) {
          setSelectedPartIds([partId]);
        }
        const label =
          targets.length === 1
            ? m.parts.find((p) => p.part_id === targets[0])?.name || '零件'
            : `已選取 ${targets.length} 個零件`;
        setContextMenu({ x: clientX, y: clientY, targetPartIds: targets, label });
      },
      onTransformChange: (partId, transform) => {
        setVisualStates((prev) => {
          const existing = prev[partId];
          if (!existing) return prev;
          return {
            ...prev,
            [partId]: { ...existing, transform },
          };
        });
      },
      onCameraUpdate: (quat) => {
        setCameraQuat(quat);
        setProjectionTick((t) => (t + 1) % 100000);
      },
    });

    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [showToast]);

  // Health check + auto-load sample_assembly.stp on startup
  useEffect(() => {
    let active = true;
    (async () => {
      const ok = await checkHealth();
      if (!active) return;
      setBackendOnline(ok);
      if (ok) {
        await refreshLocalFiles();
        await handleLoadSample();
      } else {
        showToast('無法連線至後端分析核心 (http://127.0.0.1:8000)', true);
      }
    })();
    return () => {
      active = false;
    };
  }, [handleLoadSample, refreshLocalFiles, showToast]);

  // Sync visual states & selection to engine
  useEffect(() => {
    engineRef.current?.applyVisualStates(visualStates, selectedPartIds);
  }, [visualStates, selectedPartIds]);

  useEffect(() => {
    engineRef.current?.setDisplayMode(displayMode);
  }, [displayMode]);

  useEffect(() => {
    engineRef.current?.setMouseMode(mouseMode);
  }, [mouseMode]);

  useEffect(() => {
    engineRef.current?.setToolMode(toolMode);
    if (toolMode !== 'measure_point' && toolMode !== 'measure_face') {
      setPendingPoint(null);
      setPendingFace(null);
    }
  }, [toolMode]);

  useEffect(() => {
    const targetId = selectedPartIds.length === 1 ? selectedPartIds[0] : null;
    engineRef.current?.setTransformGizmo(gizmoEnabled && !!targetId, gizmoMode, targetId);
  }, [gizmoEnabled, gizmoMode, selectedPartIds]);

  useEffect(() => {
    engineRef.current?.syncMeasurements(measurements, pendingPoint);
  }, [measurements, pendingPoint]);

  useEffect(() => {
    const faces: Array<{ part_id: string; face_id: number; color?: string }> = [];
    for (const m of measurements) {
      if (m.kind === 'face') {
        if (m.faceA) faces.push({ ...m.faceA, color: '#f59e0b' });
        if (m.faceB) faces.push({ ...m.faceB, color: '#06b6d4' });
      }
    }
    if (pendingFace) {
      faces.push({ part_id: pendingFace.part_id, face_id: pendingFace.face_id, color: '#f59e0b' });
    }
    engineRef.current?.setHighlightedFaces(faces);
  }, [measurements, pendingFace]);

  useEffect(() => {
    engineRef.current?.setExplodeFactor(explodePercent / 100);
  }, [explodePercent]);

  useEffect(() => {
    engineRef.current?.setSection(section);
  }, [section]);

  // Handlers
  const handleSelectParts = useCallback((partIds: string[], ctrlKey: boolean) => {
    setSelectedPartIds((prev) => {
      if (!ctrlKey) return partIds;
      const set = new Set(prev);
      const allIn = partIds.every((id) => set.has(id));
      for (const id of partIds) {
        if (allIn) set.delete(id);
        else set.add(id);
      }
      return Array.from(set);
    });
  }, []);

  const handleTogglePartsVisibility = useCallback((partIds: string[], visible: boolean) => {
    setVisualStates((prev) => {
      const next = { ...prev };
      for (const id of partIds) {
        if (next[id]) next[id] = { ...next[id], visible };
      }
      return next;
    });
  }, []);

  const handleShowAllParts = useCallback(() => {
    setVisualStates((prev) => {
      const next = { ...prev };
      for (const id of Object.keys(next)) {
        next[id] = { ...next[id], visible: true };
      }
      return next;
    });
  }, []);

  const handleIsolateParts = useCallback((partIds: string[]) => {
    const keep = new Set(partIds);
    setVisualStates((prev) => {
      const next = { ...prev };
      for (const id of Object.keys(next)) {
        next[id] = { ...next[id], visible: keep.has(id) };
      }
      return next;
    });
    showToast(`已隔離顯示 ${partIds.length} 個零件`);
  }, [showToast]);

  const handleChangeColor = useCallback((partIds: string[], color: string) => {
    setVisualStates((prev) => {
      const next = { ...prev };
      for (const id of partIds) {
        if (next[id]) next[id] = { ...next[id], color };
      }
      return next;
    });
  }, []);

  const handleResetColor = useCallback((partIds: string[]) => {
    setVisualStates((prev) => {
      const next = { ...prev };
      for (const id of partIds) {
        if (next[id]) next[id] = { ...next[id], color: next[id].originalColor };
      }
      return next;
    });
  }, []);

  const handleChangeTransparency = useCallback((partIds: string[], transparency: number) => {
    setVisualStates((prev) => {
      const next = { ...prev };
      for (const id of partIds) {
        if (next[id]) next[id] = { ...next[id], transparency };
      }
      return next;
    });
  }, []);

  const handleSectionChange = useCallback(
    (patch: Partial<SectionState>) => {
      setSection((prev) => {
        const next: SectionState = { ...prev, ...patch };
        if (patch.planeType && patch.planeType !== prev.planeType && modelRef.current) {
          const [minPos, maxPos, midPos] = getSectionRange(modelRef.current, patch.planeType);
          next.minPos = minPos;
          next.maxPos = maxPos;
          next.position = midPos;
        }
        return next;
      });
    },
    []
  );

  const handleSectionUseSelectedFace = useCallback(async () => {
    if (!model || !selectedFace) return;
    try {
      const t = visualStates[selectedFace.part_id]?.transform || ZERO_TRANSFORM;
      const res = await fetchFaceNormal(model.model_id, selectedFace.part_id, selectedFace.face_id, t);
      const [minPos, maxPos] = getSectionRange(model, 'face');
      setSection((prev) => ({
        ...prev,
        enabled: true,
        planeType: 'face',
        customNormal: res.normal,
        customOrigin: res.center,
        minPos,
        maxPos,
        position: 0,
      }));
      showToast('已以選定面作為剖切基準平面');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '無法取得選定面法向量';
      showToast(msg, true);
    }
  }, [model, selectedFace, visualStates, showToast]);

  const handleViewPreset = useCallback(
    async (preset: ViewPreset) => {
      if (preset === 'normal_to_face') {
        if (!model || !selectedFace) return;
        try {
          const t = visualStates[selectedFace.part_id]?.transform || ZERO_TRANSFORM;
          const res = await fetchFaceNormal(
            model.model_id,
            selectedFace.part_id,
            selectedFace.face_id,
            t
          );
          engineRef.current?.setViewPreset('normal_to_face', res.normal, res.center);
          showToast('已切換為垂直於選定面視角');
        } catch {
          engineRef.current?.setViewPreset('normal_to_face', selectedFace.normal, selectedFace.point);
        }
        return;
      }
      engineRef.current?.setViewPreset(preset);
    },
    [model, selectedFace, visualStates, showToast]
  );

  const handleTransformInputChange = useCallback(
    (patch: Partial<PartTransform>) => {
      if (selectedPartIds.length !== 1) return;
      const pid = selectedPartIds[0];
      setVisualStates((prev) => {
        const existing = prev[pid];
        if (!existing) return prev;
        return {
          ...prev,
          [pid]: {
            ...existing,
            transform: { ...existing.transform, ...patch },
          },
        };
      });
    },
    [selectedPartIds]
  );

  const handleResetSelectedTransform = useCallback(() => {
    if (selectedPartIds.length !== 1) return;
    const pid = selectedPartIds[0];
    setVisualStates((prev) => {
      const existing = prev[pid];
      if (!existing) return prev;
      return {
        ...prev,
        [pid]: { ...existing, transform: { ...ZERO_TRANSFORM } },
      };
    });
    showToast('已重設選定零件位置');
  }, [selectedPartIds, showToast]);

  const handleResetAllTransforms = useCallback(() => {
    setVisualStates((prev) => {
      const next = { ...prev };
      for (const id of Object.keys(next)) {
        next[id] = { ...next[id], transform: { ...ZERO_TRANSFORM } };
      }
      return next;
    });
    setExplodePercent(0);
    showToast('已重設全部零件位置');
  }, [showToast]);

  const handleExportBom = useCallback(async () => {
    if (!model) return;
    try {
      showToast('正在產生 BOM Excel...');
      const blob = await exportBomExcel(model.model_id, buildOverrides());
      const base = model.filename.replace(/\.(stp|step)$/i, '');
      triggerBlobDownload(blob, `${base}_BOM.xlsx`);
      showToast('BOM Excel 匯出完成');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出 BOM 失敗', true);
    }
  }, [model, buildOverrides, showToast]);

  const handleExportStpConfirm = useCallback(
    async (includeHidden: boolean) => {
      if (!model) return;
      setExportingStp(true);
      try {
        const blob = await exportModifiedStep(model.model_id, buildOverrides(), includeHidden);
        const base = model.filename.replace(/\.(stp|step)$/i, '');
        triggerBlobDownload(blob, `${base}_modified.stp`);
        setExportStpOpen(false);
        showToast('修改後 STP 匯出完成');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '匯出 STP 失敗', true);
      } finally {
        setExportingStp(false);
      }
    },
    [model, buildOverrides, showToast]
  );

  const handleConfirmMarkup = useCallback(() => {
    if (!pendingMarkupDraft) return;
    const text = markupDraftText.trim() || '標註';
    setMarkups((prev) => [
      ...prev,
      {
        id: `mk_${Date.now()}`,
        partId: pendingMarkupDraft.partId,
        partName: pendingMarkupDraft.partName,
        position: pendingMarkupDraft.position,
        normal: pendingMarkupDraft.normal,
        text,
        createdAt: new Date().toLocaleTimeString('zh-TW'),
      },
    ]);
    setPendingMarkupDraft(null);
    setMarkupDraftText('');
    setToolMode('none');
    showToast('已新增 3D 空間標註');
  }, [pendingMarkupDraft, markupDraftText, showToast]);

  // Projected 2D overlay data
  const projectedMeasurements = useMemo(() => {
    const eng = engineRef.current;
    if (!eng) return measurements;
    return measurements.map((m) => {
      const mid: Vec3 = [
        (m.p1[0] + m.p2[0]) * 0.5,
        (m.p1[1] + m.p2[1]) * 0.5,
        (m.p1[2] + m.p2[2]) * 0.5,
      ];
      return {
        ...m,
        screenMid: eng.projectPoint(mid),
      };
    });
  }, [measurements, cameraQuat]);

  const projectedMarkups = useMemo(() => {
    const eng = engineRef.current;
    if (!eng) return markups;
    return markups.map((mk) => ({
      ...mk,
      screenPos: eng.projectPoint(mk.position),
    }));
  }, [markups, cameraQuat]);

  const selectedParts = useMemo(() => {
    if (!model) return [];
    const set = new Set(selectedPartIds);
    return model.parts.filter((p) => set.has(p.part_id));
  }, [model, selectedPartIds]);

  const selectedTransform: PartTransform =
    selectedPartIds.length === 1
      ? visualStates[selectedPartIds[0]]?.transform || ZERO_TRANSFORM
      : ZERO_TRANSFORM;

  const modeHint = useMemo(() => {
    if (toolMode === 'measure_point') return '模式：點對點距離量測 — 請依序點選兩點';
    if (toolMode === 'measure_face') return '模式：面到面最小距離量測 — 請依序點選兩個幾何面';
    if (toolMode === 'markup') return '模式：3D 空間標註 — 請在模型上點選要放置標註的位置';
    if (gizmoEnabled && selectedPartIds.length === 1) {
      return gizmoMode === 'translate'
        ? '模式：3D 移動座標軸 — 拖曳軸向移動零件'
        : '模式：3D 旋轉座標軸 — 拖曳圓環旋轉零件';
    }
    if (mouseMode === 'pan') return '滑鼠模式：平移視角';
    if (mouseMode === 'rotate') return '滑鼠模式：旋轉視角';
    if (mouseMode === 'zoom') return '滑鼠模式：縮放視角';
    return '左鍵拖曳旋轉 · 滾輪縮放 · Ctrl+左鍵多選 · 右鍵選單';
  }, [toolMode, gizmoEnabled, gizmoMode, selectedPartIds.length, mouseMode]);

  return (
    <div className="app-shell">
      <RibbonToolbar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        backendOnline={backendOnline}
        hasModel={Boolean(model)}
        localFiles={localFiles}
        onRefreshLocalFiles={refreshLocalFiles}
        onOpenFileUpload={handleUploadFile}
        onLoadLocalFile={handleLoadSample}
        onExportPng={() =>
          engineRef.current?.exportPng(measurements, markups, model?.filename || 'cad_model')
        }
        onExportBom={handleExportBom}
        onOpenExportStp={() => setExportStpOpen(true)}
        onViewPreset={handleViewPreset}
        hasSelectedFace={Boolean(selectedFace)}
        displayMode={displayMode}
        onDisplayModeChange={setDisplayMode}
        mouseMode={mouseMode}
        onMouseModeChange={setMouseMode}
        section={section}
        onSectionChange={handleSectionChange}
        onSectionUseSelectedFace={handleSectionUseSelectedFace}
        gizmoEnabled={gizmoEnabled}
        gizmoMode={gizmoMode}
        onToggleGizmo={() => setGizmoEnabled((v) => !v)}
        onGizmoModeChange={setGizmoMode}
        selectedCount={selectedPartIds.length}
        selectedTransform={selectedTransform}
        onTransformInputChange={handleTransformInputChange}
        onResetSelectedTransform={handleResetSelectedTransform}
        onResetAllTransforms={handleResetAllTransforms}
        toolMode={toolMode}
        onToolModeChange={setToolMode}
        onClearMeasurements={() => {
          setMeasurements([]);
          setPendingPoint(null);
          setPendingFace(null);
          showToast('已清除所有量測結果');
        }}
        explodePercent={explodePercent}
        onExplodePercentChange={setExplodePercent}
        propertiesOpen={propertiesOpen}
        onToggleProperties={() => setPropertiesOpen((v) => !v)}
      />

      <main className="workspace-main">
        <ModelTreePanel
          tree={model?.tree || []}
          visualStates={visualStates}
          selectedPartIds={selectedPartIds}
          markups={markups}
          onSelectParts={handleSelectParts}
          onTogglePartsVisibility={handleTogglePartsVisibility}
          onShowAllParts={handleShowAllParts}
          onContextMenu={(x, y, partIds, label) =>
            setContextMenu({ x, y, targetPartIds: partIds, label })
          }
          onFocusMarkup={(mk) => engineRef.current?.focusOnPoint(mk.position)}
          onUpdateMarkupText={(id, text) =>
            setMarkups((prev) => prev.map((m) => (m.id === id ? { ...m, text } : m)))
          }
          onDeleteMarkup={(id) => setMarkups((prev) => prev.filter((m) => m.id !== id))}
        />

        <section className="viewport-container">
          <div ref={viewportHostRef} className="viewport-canvas-host" />

          <MarkupOverlay
            measurements={projectedMeasurements}
            markups={projectedMarkups}
            onFocusMarkup={(mk) => engineRef.current?.focusOnPoint(mk.position)}
          />

          <AxisGizmo cameraQuat={cameraQuat} onSnapView={handleViewPreset} />

          {toolMode !== 'none' && (
            <div className="viewport-hint-banner">{modeHint}</div>
          )}

          {propertiesOpen && selectedParts.length > 0 && (
            <PropertiesPanel
              selectedParts={selectedParts}
              visualStates={visualStates}
              onClose={() => setPropertiesOpen(false)}
              onChangeColor={handleChangeColor}
              onResetColor={handleResetColor}
              onChangeTransparency={handleChangeTransparency}
            />
          )}

          {loading && (
            <div className="viewport-overlay-center">
              <div className="loading-card">
                <div className="spinner" />
                <div style={{ fontWeight: 600, color: '#1e293b' }}>{loadingText}</div>
              </div>
            </div>
          )}

          {toast && (
            <div className={`toast-banner ${toast.isError ? 'error' : ''}`}>{toast.text}</div>
          )}
        </section>
      </main>

      <StatusBar
        filename={model?.filename || ''}
        loadTimeMs={model?.load_time_ms ?? null}
        totalTriangles={model?.total_triangles ?? 0}
        selectedNames={selectedParts.map((p) => p.name)}
        modeHint={modeHint}
      />

      <ContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onHide={(ids) => handleTogglePartsVisibility(ids, false)}
        onShow={(ids) => handleTogglePartsVisibility(ids, true)}
        onIsolate={handleIsolateParts}
        onChangeColor={handleChangeColor}
        onChangeTransparency={handleChangeTransparency}
      />

      <ExportStpModal
        open={exportStpOpen}
        filename={model?.filename || ''}
        exporting={exportingStp}
        onClose={() => setExportStpOpen(false)}
        onConfirm={handleExportStpConfirm}
      />

      {pendingMarkupDraft && (
        <div className="modal-backdrop" onClick={() => setPendingMarkupDraft(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>新增 3D 空間標註</span>
            </div>
            <div className="modal-body">
              <div style={{ marginBottom: 6, color: '#475569' }}>
                目標：<strong>{pendingMarkupDraft.partName}</strong>
              </div>
              <textarea
                className="markup-edit-input"
                style={{ minHeight: 72 }}
                placeholder="請輸入標註說明文字..."
                autoFocus
                value={markupDraftText}
                onChange={(e) => setMarkupDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    handleConfirmMarkup();
                  }
                }}
              />
            </div>
            <div className="modal-footer">
              <button className="btn-secondary" onClick={() => setPendingMarkupDraft(null)}>
                取消
              </button>
              <button className="btn-primary" onClick={handleConfirmMarkup}>
                新增標註
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
