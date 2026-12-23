import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Focus, Palette, Sliders } from 'lucide-react';
import type { ContextMenuState } from '../types/cad';

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
  onHide: (partIds: string[]) => void;
  onShow: (partIds: string[]) => void;
  onIsolate: (partIds: string[]) => void;
  onChangeColor: (partIds: string[], color: string) => void;
  onChangeTransparency: (partIds: string[], transparency: number) => void;
}

const TRANSPARENCY_OPTIONS = [
  { label: '0%（不透明）', value: 0 },
  { label: '30%', value: 30 },
  { label: '50%', value: 50 },
  { label: '70%', value: 70 },
  { label: '85%', value: 85 },
];

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  onClose,
  onHide,
  onShow,
  onIsolate,
  onChangeColor,
  onChangeTransparency,
}) => {
  const [showAlpha, setShowAlpha] = useState(false);

  useEffect(() => {
    setShowAlpha(false);
    if (!menu) return;
    const handleClick = () => onClose();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('click', handleClick);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleClick);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const left = Math.min(menu.x, window.innerWidth - 205);
  const top = Math.min(menu.y, window.innerHeight - 250);

  return (
    <div
      className="context-menu"
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="context-menu-header" title={menu.label}>
        {menu.label}
      </div>

      <button
        className="context-menu-item"
        onClick={() => {
          onHide(menu.targetPartIds);
          onClose();
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <EyeOff size={13} />
          隱藏
        </span>
      </button>

      <button
        className="context-menu-item"
        onClick={() => {
          onShow(menu.targetPartIds);
          onClose();
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Eye size={13} />
          顯示
        </span>
      </button>

      <button
        className="context-menu-item"
        onClick={() => {
          onIsolate(menu.targetPartIds);
          onClose();
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Focus size={13} />
          隔離（僅顯示此件）
        </span>
      </button>

      <div className="context-menu-divider" />

      <label className="context-menu-item" style={{ cursor: 'pointer' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Palette size={13} />
          變更顏色
        </span>
        <input
          type="color"
          style={{ width: 24, height: 18, border: 'none', padding: 0, background: 'transparent', cursor: 'pointer' }}
          onChange={(e) => {
            onChangeColor(menu.targetPartIds, e.target.value);
          }}
        />
      </label>

      <button
        className="context-menu-item"
        onClick={() => setShowAlpha((v) => !v)}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Sliders size={13} />
          透明度
        </span>
        <span style={{ fontSize: 10.5, color: '#64748b' }}>{showAlpha ? '▾' : '▸'}</span>
      </button>

      {showAlpha && (
        <div style={{ paddingLeft: 14, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {TRANSPARENCY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              className="context-menu-item"
              style={{ fontSize: 11.5, padding: '4px 8px' }}
              onClick={() => {
                onChangeTransparency(menu.targetPartIds, opt.value);
                onClose();
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
