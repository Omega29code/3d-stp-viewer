import React from 'react';
import type { MarkupItem, MeasurementItem } from '../types/cad';

interface MarkupOverlayProps {
  measurements: MeasurementItem[];
  markups: MarkupItem[];
  onFocusMarkup: (mk: MarkupItem) => void;
}

export const MarkupOverlay: React.FC<MarkupOverlayProps> = ({
  measurements,
  markups,
  onFocusMarkup,
}) => {
  return (
    <div className="overlay-layer">
      {measurements.map((m) => {
        if (!m.screenMid || !m.screenMid.visible) return null;
        return (
          <div
            key={m.id}
            className="measure-badge"
            style={{ left: m.screenMid.x, top: m.screenMid.y }}
          >
            <div className="measure-badge-main">
              {m.kind === 'face' ? '面距' : '距離'}：{m.distance.toFixed(2)} mm
            </div>
            <div className="measure-badge-sub">
              ΔX {m.dx.toFixed(2)} / ΔY {m.dy.toFixed(2)} / ΔZ {m.dz.toFixed(2)}
            </div>
          </div>
        );
      })}

      {markups.map((mk, idx) => {
        if (!mk.screenPos || !mk.screenPos.visible) return null;
        return (
          <div
            key={mk.id}
            className="markup-pin"
            style={{ left: mk.screenPos.x, top: mk.screenPos.y }}
            onClick={() => onFocusMarkup(mk)}
            title={mk.partName}
          >
            <div className="markup-pin-dot">
              <span>{idx + 1}</span>
            </div>
            <div className="markup-pin-label">{mk.text}</div>
          </div>
        );
      })}
    </div>
  );
};
