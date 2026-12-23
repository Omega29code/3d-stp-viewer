import React from 'react';
import { RotateCcw, X } from 'lucide-react';
import type { PartData, PartVisualState } from '../types/cad';

interface PropertiesPanelProps {
  selectedParts: PartData[];
  visualStates: Record<string, PartVisualState>;
  onClose: () => void;
  onChangeColor: (partIds: string[], color: string) => void;
  onResetColor: (partIds: string[]) => void;
  onChangeTransparency: (partIds: string[], transparency: number) => void;
}

const PRESET_COLORS = [
  '#2563eb',
  '#0284c7',
  '#059669',
  '#d97706',
  '#dc2626',
  '#7c3aed',
  '#475569',
  '#cbd5e1',
];

export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  selectedParts,
  visualStates,
  onClose,
  onChangeColor,
  onResetColor,
  onChangeTransparency,
}) => {
  if (selectedParts.length === 0) return null;

  const partIds = selectedParts.map((p) => p.part_id);
  const firstId = selectedParts[0].part_id;
  const firstState = visualStates[firstId];
  const activeColor = firstState?.color || selectedParts[0].color || '#94a3b8';
  const activeTransparency = firstState?.transparency ?? 0;

  // Aggregate geometry properties cleanly across single or multi-select
  let totalVolume = 0;
  let totalArea = 0;
  let totalTris = 0;
  let totalFaces = 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const p of selectedParts) {
    totalVolume += p.volume_mm3 || 0;
    totalArea += p.surface_area_mm2 || 0;
    totalTris += p.triangle_count || 0;
    totalFaces += p.face_count || 0;
    minX = Math.min(minX, p.bbox.min[0]);
    minY = Math.min(minY, p.bbox.min[1]);
    minZ = Math.min(minZ, p.bbox.min[2]);
    maxX = Math.max(maxX, p.bbox.max[0]);
    maxY = Math.max(maxY, p.bbox.max[1]);
    maxZ = Math.max(maxZ, p.bbox.max[2]);
  }

  const sizeL = Number.isFinite(maxX - minX) ? maxX - minX : 0;
  const sizeW = Number.isFinite(maxY - minY) ? maxY - minY : 0;
  const sizeH = Number.isFinite(maxZ - minZ) ? maxZ - minZ : 0;

  return (
    <aside className="properties-panel">
      <div className="panel-header">
        <span>
          {selectedParts.length === 1
            ? '零件屬性'
            : `已選取 ${selectedParts.length} 個零件`}
        </span>
        <button className="icon-btn" title="關閉屬性面板" onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <div className="properties-section">
        <div className="properties-title">識別資訊</div>
        <div className="prop-row">
          <span className="prop-label">名稱</span>
          <span
            className="prop-value"
            style={{ maxWidth: 165, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            title={selectedParts.length === 1 ? selectedParts[0].name : `${selectedParts.length} 個零件`}
          >
            {selectedParts.length === 1 ? selectedParts[0].name : `多選 (${selectedParts.length})`}
          </span>
        </div>
        {selectedParts.length === 1 && (
          <div className="prop-row">
            <span className="prop-label">層級路徑</span>
            <span
              className="prop-value"
              style={{ maxWidth: 165, fontSize: 10.5, fontWeight: 500, color: '#475569', wordBreak: 'break-all' }}
            >
              {selectedParts[0].hierarchy_path}
            </span>
          </div>
        )}
      </div>

      <div className="properties-section">
        <div className="properties-title">外觀設定</div>
        <div className="prop-row">
          <span className="prop-label">變更顏色</span>
          <div className="color-swatch-row">
            <input
              type="color"
              className="color-picker-input"
              value={activeColor}
              onChange={(e) => onChangeColor(partIds, e.target.value)}
            />
            <button
              className="ribbon-btn-sm"
              title="重設原始顏色"
              onClick={() => onResetColor(partIds)}
            >
              <RotateCcw size={11} />
              重設原始顏色
            </button>
          </div>
        </div>
        <div className="color-swatch-row" style={{ marginTop: 6, marginBottom: 8 }}>
          {PRESET_COLORS.map((hex) => (
            <button
              key={hex}
              className="preset-color-dot"
              style={{ background: hex }}
              title={`套用顏色 ${hex}`}
              onClick={() => onChangeColor(partIds, hex)}
            />
          ))}
        </div>

        <div className="prop-row">
          <span className="prop-label">透明度</span>
          <span className="prop-value">{activeTransparency}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={90}
          step={5}
          value={activeTransparency}
          style={{ width: '100%', accentColor: '#2563eb' }}
          onChange={(e) => onChangeTransparency(partIds, parseInt(e.target.value, 10))}
        />
      </div>

      <div className="properties-section">
        <div className="properties-title">
          幾何屬性{selectedParts.length > 1 ? '（合計）' : ''}
        </div>
        <div className="prop-row">
          <span className="prop-label">體積 (mm³)</span>
          <span className="prop-value">{totalVolume.toLocaleString('zh-TW', { maximumFractionDigits: 2 })}</span>
        </div>
        <div className="prop-row">
          <span className="prop-label">表面積 (mm²)</span>
          <span className="prop-value">{totalArea.toLocaleString('zh-TW', { maximumFractionDigits: 2 })}</span>
        </div>
        <div className="prop-row">
          <span className="prop-label">包圍盒 (L×W×H mm)</span>
          <span className="prop-value" style={{ fontSize: 10.5 }}>
            {sizeL.toFixed(1)} × {sizeW.toFixed(1)} × {sizeH.toFixed(1)}
          </span>
        </div>
        <div className="prop-row">
          <span className="prop-label">面數 / 三角面</span>
          <span className="prop-value">
            {totalFaces.toLocaleString()} / {totalTris.toLocaleString()}
          </span>
        </div>
      </div>
    </aside>
  );
};
