import React from 'react';
import * as THREE from 'three';
import type { ViewPreset } from '../types/cad';

interface AxisGizmoProps {
  cameraQuat: [number, number, number, number];
  onSnapView: (preset: ViewPreset) => void;
}

interface AxisDef {
  label: string;
  dir: [number, number, number];
  color: string;
  preset: ViewPreset;
  negative?: boolean;
}

const AXES: AxisDef[] = [
  { label: 'X', dir: [1, 0, 0], color: '#dc2626', preset: 'right' },
  { label: 'Y', dir: [0, 1, 0], color: '#16a34a', preset: 'back' },
  { label: 'Z', dir: [0, 0, 1], color: '#2563eb', preset: 'top' },
  { label: '-X', dir: [-1, 0, 0], color: '#fca5a5', preset: 'left', negative: true },
  { label: '-Y', dir: [0, -1, 0], color: '#86efac', preset: 'front', negative: true },
  { label: '-Z', dir: [0, 0, -1], color: '#93c5fd', preset: 'bottom', negative: true },
];

export const AxisGizmo: React.FC<AxisGizmoProps> = ({ cameraQuat, onSnapView }) => {
  const cx = 48;
  const cy = 48;
  const len = 30;

  const invQuat = new THREE.Quaternion(
    cameraQuat[0],
    cameraQuat[1],
    cameraQuat[2],
    cameraQuat[3]
  ).invert();

  const projected = AXES.map((axis) => {
    const v = new THREE.Vector3(axis.dir[0], axis.dir[1], axis.dir[2]).applyQuaternion(invQuat);
    return {
      ...axis,
      px: cx + v.x * len,
      py: cy - v.y * len,
      depth: v.z,
    };
  }).sort((a, b) => a.depth - b.depth);

  return (
    <div className="axis-gizmo-host" title="點擊座標軸快速切換視角">
      <svg width={96} height={96} viewBox="0 0 96 96">
        <circle
          cx={cx}
          cy={cy}
          r={42}
          fill="rgba(255,255,255,0.42)"
          stroke="rgba(148,163,184,0.5)"
          strokeWidth={1}
        />
        {projected.map((ax) => (
          <g
            key={ax.label}
            style={{ cursor: 'pointer' }}
            onClick={() => onSnapView(ax.preset)}
          >
            {!ax.negative && (
              <line
                x1={cx}
                y1={cy}
                x2={ax.px}
                y2={ax.py}
                stroke={ax.color}
                strokeWidth={2.5}
                strokeLinecap="round"
              />
            )}
            <circle
              cx={ax.px}
              cy={ax.py}
              r={ax.negative ? 6 : 9}
              fill={ax.negative ? 'rgba(255,255,255,0.85)' : ax.color}
              stroke={ax.color}
              strokeWidth={ax.negative ? 1.5 : 1}
            />
            {!ax.negative && (
              <text
                x={ax.px}
                y={ax.py + 3.5}
                textAnchor="middle"
                fontSize={9.5}
                fontWeight={800}
                fill="#fff"
                style={{ pointerEvents: 'none' }}
              >
                {ax.label}
              </text>
            )}
          </g>
        ))}
        <circle cx={cx} cy={cy} r={3.5} fill="#334155" />
      </svg>
    </div>
  );
};
