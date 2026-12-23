import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  Box,
  ChevronDown,
  Compass,
  Crosshair,
  Download,
  Eraser,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  Hand,
  Layers,
  Maximize2,
  MousePointer2,
  Move,
  Move3d,
  Pin,
  RotateCcw,
  RotateCw,
  Ruler,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  ZoomIn,
} from 'lucide-react';
import type {
  DisplayMode,
  GizmoMode,
  LocalFileInfo,
  MouseMode,
  PartTransform,
  RibbonTab,
  SectionPlaneType,
  SectionState,
  ToolMode,
  ViewPreset,
} from '../types/cad';

interface RibbonToolbarProps {
  activeTab: RibbonTab;
  onTabChange: (tab: RibbonTab) => void;
  backendOnline: boolean;
  hasModel: boolean;
  localFiles: LocalFileInfo[];
  onRefreshLocalFiles: () => void;
  onOpenFileUpload: (file: File) => void;
  onLoadLocalFile: (filename: string) => void;
  onExportPng: () => void;
  onExportBom: () => void;
  onOpenExportStp: () => void;
  onViewPreset: (preset: ViewPreset) => void;
  hasSelectedFace: boolean;
  displayMode: DisplayMode;
  onDisplayModeChange: (mode: DisplayMode) => void;
  mouseMode: MouseMode;
  onMouseModeChange: (mode: MouseMode) => void;
  section: SectionState;
  onSectionChange: (patch: Partial<SectionState>) => void;
  onSectionUseSelectedFace: () => void;
  gizmoEnabled: boolean;
  gizmoMode: GizmoMode;
  onToggleGizmo: () => void;
  onGizmoModeChange: (mode: GizmoMode) => void;
  selectedCount: number;
  selectedTransform: PartTransform;
  onTransformInputChange: (patch: Partial<PartTransform>) => void;
  onResetSelectedTransform: () => void;
  onResetAllTransforms: () => void;
  toolMode: ToolMode;
  onToolModeChange: (mode: ToolMode) => void;
  onClearMeasurements: () => void;
  explodePercent: number;
  onExplodePercentChange: (val: number) => void;
  propertiesOpen: boolean;
  onToggleProperties: () => void;
}

const TABS: { key: RibbonTab; label: string }[] = [
  { key: 'home', label: '首頁' },
  { key: 'section', label: '剖面' },
  { key: 'transform', label: '變換' },
  { key: 'tools', label: '量測與工具' },
];

export const RibbonToolbar: React.FC<RibbonToolbarProps> = ({
  activeTab,
  onTabChange,
  backendOnline,
  hasModel,
  localFiles,
  onRefreshLocalFiles,
  onOpenFileUpload,
  onLoadLocalFile,
  onExportPng,
  onExportBom,
  onOpenExportStp,
  onViewPreset,
  hasSelectedFace,
  displayMode,
  onDisplayModeChange,
  mouseMode,
  onMouseModeChange,
  section,
  onSectionChange,
  onSectionUseSelectedFace,
  gizmoEnabled,
  gizmoMode,
  onToggleGizmo,
  onGizmoModeChange,
  selectedCount,
  selectedTransform,
  onTransformInputChange,
  onResetSelectedTransform,
  onResetAllTransforms,
  toolMode,
  onToolModeChange,
  onClearMeasurements,
  explodePercent,
  onExplodePercentChange,
  propertiesOpen,
  onToggleProperties,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const localBtnRef = useRef<HTMLButtonElement>(null);
  const [localMenuOpen, setLocalMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    if (!localMenuOpen) return;
    const onClickOutside = () => setLocalMenuOpen(false);
    window.addEventListener('click', onClickOutside);
    return () => window.removeEventListener('click', onClickOutside);
  }, [localMenuOpen]);

  const handleOpenLocalMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!localMenuOpen) {
      onRefreshLocalFiles();
      const rect = localBtnRef.current?.getBoundingClientRect();
      if (rect) {
        setMenuPos({ top: rect.bottom + 3, left: rect.left });
      }
    }
    setLocalMenuOpen((v) => !v);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      onOpenFileUpload(f);
    }
    e.target.value = '';
  };

  const renderNumberInput = (label: string, field: keyof PartTransform, step = 1) => (
    <div className="ribbon-row" key={field}>
      <span className="ribbon-control-label" style={{ width: 24, textAlign: 'right' }}>
        {label}
      </span>
      <input
        type="number"
        step={step}
        className="ribbon-num-input"
        disabled={selectedCount !== 1}
        value={Number.isFinite(selectedTransform[field]) ? selectedTransform[field] : 0}
        onChange={(e) => {
          const val = parseFloat(e.target.value);
          onTransformInputChange({ [field]: Number.isFinite(val) ? val : 0 });
        }}
      />
    </div>
  );

  const formatSize = (bytes: number) => {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  };

  return (
    <header className="ribbon-container">
      <input
        ref={fileInputRef}
        type="file"
        accept=".stp,.step,.STP,.STEP"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      <div className="ribbon-header">
        <div className="ribbon-brand">
          <span className="ribbon-brand-badge">3D</span>
          <span>STEP CAD 檢視與分析工作台</span>
          <span className="ribbon-brand-tag">CEI CED RF v0.8</span>
        </div>

        <nav className="ribbon-tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              className={`ribbon-tab ${activeTab === t.key ? 'active' : ''}`}
              onClick={() => onTabChange(t.key)}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="ribbon-header-right">
          <span className={`connection-dot ${backendOnline ? '' : 'offline'}`} />
          <span>{backendOnline ? '分析核心連線中' : '後端未連線'}</span>
        </div>
      </div>

      <div className="ribbon-body">
        {activeTab === 'home' && (
          <>
            {/* 開啟檔案 */}
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className="ribbon-btn"
                  title="選擇並上傳 .stp 或 .step 檔案"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FolderOpen size={20} color="#2563eb" />
                  <span>開啟 .stp/.step</span>
                </button>
                <div className="dropdown-wrap">
                  <button
                    ref={localBtnRef}
                    className="ribbon-btn"
                    title="從工作區快速開啟本地 STP 模型"
                    onClick={handleOpenLocalMenu}
                  >
                    <Layers size={20} color="#0f766e" />
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                      本地模型
                      <ChevronDown size={12} />
                    </span>
                  </button>
                  {localMenuOpen && (
                    <div
                      className="dropdown-menu"
                      style={{ top: menuPos.top, left: menuPos.left }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {localFiles.length === 0 ? (
                        <div style={{ padding: '8px 10px', color: '#64748b', fontSize: 11.5 }}>
                          找不到本地 .stp 檔案
                        </div>
                      ) : (
                        localFiles.map((f) => (
                          <button
                            key={f.name}
                            className="dropdown-item"
                            onClick={() => {
                              setLocalMenuOpen(false);
                              onLoadLocalFile(f.name);
                            }}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {f.name}
                            </span>
                            <span className="dropdown-item-meta">{formatSize(f.size_bytes)}</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="ribbon-group-caption">開啟檔案</div>
            </div>

            {/* 匯出 */}
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className="ribbon-btn"
                  disabled={!hasModel}
                  title="匯出含漸層背景與 2D 標註的高解析 PNG 圖片"
                  onClick={onExportPng}
                >
                  <Download size={20} color="#0284c7" />
                  <span>匯出 PNG</span>
                </button>
                <button
                  className="ribbon-btn"
                  disabled={!hasModel}
                  title="匯出零件清單 BOM Excel 報表"
                  onClick={onExportBom}
                >
                  <FileSpreadsheet size={20} color="#15803d" />
                  <span>匯出 BOM Excel</span>
                </button>
                <button
                  className="ribbon-btn"
                  disabled={!hasModel}
                  title="匯出套用變換與顏色後的 STP 檔案"
                  onClick={onOpenExportStp}
                >
                  <Box size={20} color="#b45309" />
                  <span>匯出修改後 STP</span>
                </button>
              </div>
              <div className="ribbon-group-caption">匯出</div>
            </div>

            {/* 視角預設 */}
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className="ribbon-btn"
                  disabled={!hasModel}
                  title="切換為等角視圖"
                  onClick={() => onViewPreset('iso')}
                >
                  <Compass size={19} color="#334155" />
                  <span>等角視圖</span>
                </button>
                <div className="ribbon-col">
                  <div className="ribbon-row">
                    <button
                      className="ribbon-btn-sm"
                      disabled={!hasModel}
                      onClick={() => onViewPreset('top')}
                    >
                      上視
                    </button>
                    <button
                      className="ribbon-btn-sm"
                      disabled={!hasModel}
                      onClick={() => onViewPreset('front')}
                    >
                      前視
                    </button>
                    <button
                      className="ribbon-btn-sm"
                      disabled={!hasModel}
                      onClick={() => onViewPreset('right')}
                    >
                      右視
                    </button>
                  </div>
                  <div className="ribbon-row">
                    <button
                      className="ribbon-btn-sm"
                      disabled={!hasModel || !hasSelectedFace}
                      title="將視角對齊並垂直於目前選定的面"
                      onClick={() => onViewPreset('normal_to_face')}
                    >
                      <ArrowDown size={12} />
                      垂直於選定面
                    </button>
                  </div>
                </div>
                <button
                  className="ribbon-btn"
                  disabled={!hasModel}
                  title="自動縮放模型以適應視窗"
                  onClick={() => onViewPreset('fit')}
                >
                  <Maximize2 size={19} color="#334155" />
                  <span>適應視窗</span>
                </button>
              </div>
              <div className="ribbon-group-caption">視角預設</div>
            </div>

            {/* 顯示模式 */}
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${displayMode === 'shaded_edges' ? 'active' : ''}`}
                  onClick={() => onDisplayModeChange('shaded_edges')}
                >
                  <Box size={19} />
                  <span>著色含邊線</span>
                </button>
                <button
                  className={`ribbon-btn ${displayMode === 'shaded' ? 'active' : ''}`}
                  onClick={() => onDisplayModeChange('shaded')}
                >
                  <Sparkles size={19} />
                  <span>著色</span>
                </button>
                <button
                  className={`ribbon-btn ${displayMode === 'wireframe' ? 'active' : ''}`}
                  onClick={() => onDisplayModeChange('wireframe')}
                >
                  <Square size={19} />
                  <span>線框</span>
                </button>
                <button
                  className={`ribbon-btn ${displayMode === 'translucent' ? 'active' : ''}`}
                  onClick={() => onDisplayModeChange('translucent')}
                >
                  <Eye size={19} />
                  <span>半透明</span>
                </button>
              </div>
              <div className="ribbon-group-caption">顯示模式</div>
            </div>

            {/* 滑鼠操作模式 */}
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${mouseMode === 'select' ? 'active' : ''}`}
                  onClick={() => onMouseModeChange('select')}
                >
                  <MousePointer2 size={19} />
                  <span>選取</span>
                </button>
                <button
                  className={`ribbon-btn ${mouseMode === 'rotate' ? 'active' : ''}`}
                  onClick={() => onMouseModeChange('rotate')}
                >
                  <RotateCw size={19} />
                  <span>旋轉</span>
                </button>
                <button
                  className={`ribbon-btn ${mouseMode === 'pan' ? 'active' : ''}`}
                  onClick={() => onMouseModeChange('pan')}
                >
                  <Hand size={19} />
                  <span>平移</span>
                </button>
                <button
                  className={`ribbon-btn ${mouseMode === 'zoom' ? 'active' : ''}`}
                  onClick={() => onMouseModeChange('zoom')}
                >
                  <ZoomIn size={19} />
                  <span>縮放</span>
                </button>
              </div>
              <div className="ribbon-group-caption">滑鼠操作模式</div>
            </div>
          </>
        )}

        {activeTab === 'section' && (
          <>
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${section.enabled ? 'active' : ''}`}
                  disabled={!hasModel}
                  onClick={() => onSectionChange({ enabled: !section.enabled })}
                >
                  <Scissors size={20} color={section.enabled ? '#2563eb' : '#475569'} />
                  <span>{section.enabled ? '關閉剖面' : '啟用剖面'}</span>
                </button>
              </div>
              <div className="ribbon-group-caption">剖面開關</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content">
                {(['XY', 'YZ', 'ZX'] as SectionPlaneType[]).map((plane) => (
                  <button
                    key={plane}
                    className={`ribbon-btn ${section.planeType === plane ? 'active' : ''}`}
                    disabled={!hasModel}
                    onClick={() => onSectionChange({ planeType: plane, enabled: true })}
                  >
                    <Layers size={18} />
                    <span>{plane} 平面</span>
                  </button>
                ))}
                <button
                  className={`ribbon-btn ${section.planeType === 'face' ? 'active' : ''}`}
                  disabled={!hasModel || !hasSelectedFace}
                  title="以目前選定的幾何面作為剖切基準平面"
                  onClick={onSectionUseSelectedFace}
                >
                  <Crosshair size={18} />
                  <span>依選定面</span>
                </button>
              </div>
              <div className="ribbon-group-caption">剖切平面</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <div className="ribbon-slider-wrap">
                  <span className="ribbon-control-label">位置</span>
                  <input
                    type="range"
                    className="ribbon-slider"
                    disabled={!hasModel || !section.enabled}
                    min={section.minPos}
                    max={section.maxPos}
                    step={0.1}
                    value={section.position}
                    onChange={(e) => onSectionChange({ position: parseFloat(e.target.value) })}
                  />
                  <span className="ribbon-value-badge">{section.position.toFixed(1)} mm</span>
                </div>
                <button
                  className={`ribbon-btn ${section.flipped ? 'active' : ''}`}
                  disabled={!hasModel || !section.enabled}
                  onClick={() => onSectionChange({ flipped: !section.flipped })}
                >
                  <ArrowLeftRight size={19} />
                  <span>反轉方向</span>
                </button>
              </div>
              <div className="ribbon-group-caption">剖切位置與方向</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${section.showContour ? 'active' : ''}`}
                  disabled={!hasModel}
                  onClick={() => onSectionChange({ showContour: !section.showContour })}
                >
                  <Square size={19} color="#FF4500" />
                  <span>剖面輪廓高亮</span>
                </button>
                <button
                  className={`ribbon-btn ${section.showCap ? 'active' : ''}`}
                  disabled={!hasModel}
                  onClick={() => onSectionChange({ showCap: !section.showCap })}
                >
                  <Box size={19} color="#64748b" />
                  <span>實心剖面填色</span>
                </button>
              </div>
              <div className="ribbon-group-caption">顯示選項</div>
            </div>
          </>
        )}

        {activeTab === 'transform' && (
          <>
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${gizmoEnabled ? 'active' : ''}`}
                  disabled={selectedCount !== 1}
                  title="先選取單一零件後啟用 3D 移動/旋轉座標軸"
                  onClick={onToggleGizmo}
                >
                  <Move3d size={20} color={gizmoEnabled ? '#2563eb' : '#334155'} />
                  <span>{gizmoEnabled ? '關閉座標軸' : '啟用座標軸'}</span>
                </button>
                <div className="ribbon-col">
                  <button
                    className={`ribbon-btn-sm ${gizmoMode === 'translate' ? 'active' : ''}`}
                    disabled={!gizmoEnabled}
                    onClick={() => onGizmoModeChange('translate')}
                  >
                    <Move size={13} />
                    移動
                  </button>
                  <button
                    className={`ribbon-btn-sm ${gizmoMode === 'rotate' ? 'active' : ''}`}
                    disabled={!gizmoEnabled}
                    onClick={() => onGizmoModeChange('rotate')}
                  >
                    <RotateCw size={13} />
                    旋轉
                  </button>
                </div>
              </div>
              <div className="ribbon-group-caption">3D 變換座標軸</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content" style={{ gap: 10 }}>
                <div className="ribbon-col">
                  {renderNumberInput('ΔX', 'dx', 1)}
                  {renderNumberInput('ΔY', 'dy', 1)}
                </div>
                <div className="ribbon-col">
                  {renderNumberInput('ΔZ', 'dz', 1)}
                  <span className="ribbon-control-label" style={{ fontSize: 10.5, color: '#64748b' }}>
                    單位：mm
                  </span>
                </div>
              </div>
              <div className="ribbon-group-caption">平移量 (mm)</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content" style={{ gap: 10 }}>
                <div className="ribbon-col">
                  {renderNumberInput('Rx', 'rx', 5)}
                  {renderNumberInput('Ry', 'ry', 5)}
                </div>
                <div className="ribbon-col">
                  {renderNumberInput('Rz', 'rz', 5)}
                  <span className="ribbon-control-label" style={{ fontSize: 10.5, color: '#64748b' }}>
                    單位：°
                  </span>
                </div>
              </div>
              <div className="ribbon-group-caption">旋轉角 (°)</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className="ribbon-btn"
                  disabled={selectedCount !== 1}
                  onClick={onResetSelectedTransform}
                >
                  <RotateCcw size={19} />
                  <span>重設位置</span>
                </button>
                <button
                  className="ribbon-btn"
                  disabled={!hasModel}
                  onClick={onResetAllTransforms}
                >
                  <RotateCcw size={19} color="#b91c1c" />
                  <span>重設全部</span>
                </button>
              </div>
              <div className="ribbon-group-caption">還原</div>
            </div>
          </>
        )}

        {activeTab === 'tools' && (
          <>
            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${toolMode === 'measure_point' ? 'active' : ''}`}
                  disabled={!hasModel}
                  onClick={() =>
                    onToolModeChange(toolMode === 'measure_point' ? 'none' : 'measure_point')
                  }
                >
                  <Ruler size={19} color="#2563eb" />
                  <span>點對點距離</span>
                </button>
                <button
                  className={`ribbon-btn ${toolMode === 'measure_face' ? 'active' : ''}`}
                  disabled={!hasModel}
                  onClick={() =>
                    onToolModeChange(toolMode === 'measure_face' ? 'none' : 'measure_face')
                  }
                >
                  <Layers size={19} color="#0284c7" />
                  <span>面到面最小距離</span>
                </button>
                <button
                  className="ribbon-btn"
                  disabled={!hasModel}
                  onClick={onClearMeasurements}
                >
                  <Eraser size={19} color="#dc2626" />
                  <span>清除量測</span>
                </button>
              </div>
              <div className="ribbon-group-caption">距離量測</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${toolMode === 'markup' ? 'active' : ''}`}
                  disabled={!hasModel}
                  onClick={() => onToolModeChange(toolMode === 'markup' ? 'none' : 'markup')}
                >
                  <Pin size={19} color="#d97706" />
                  <span>3D 空間標註</span>
                </button>
              </div>
              <div className="ribbon-group-caption">空間標註</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <div className="ribbon-slider-wrap">
                  <span className="ribbon-control-label">爆炸圖</span>
                  <input
                    type="range"
                    className="ribbon-slider"
                    disabled={!hasModel}
                    min={0}
                    max={100}
                    step={1}
                    value={explodePercent}
                    onChange={(e) => onExplodePercentChange(parseInt(e.target.value, 10))}
                  />
                  <span className="ribbon-value-badge">{explodePercent}%</span>
                </div>
              </div>
              <div className="ribbon-group-caption">組裝分解</div>
            </div>

            <div className="ribbon-group">
              <div className="ribbon-group-content">
                <button
                  className={`ribbon-btn ${propertiesOpen ? 'active' : ''}`}
                  onClick={onToggleProperties}
                >
                  <SlidersHorizontal size={19} />
                  <span>屬性面板</span>
                </button>
              </div>
              <div className="ribbon-group-caption">視窗</div>
            </div>
          </>
        )}
      </div>
    </header>
  );
};
