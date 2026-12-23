import React from 'react';

interface StatusBarProps {
  filename: string;
  loadTimeMs: number | null;
  totalTriangles: number;
  selectedNames: string[];
  modeHint: string;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  filename,
  loadTimeMs,
  totalTriangles,
  selectedNames,
  modeHint,
}) => {
  const selectedLabel =
    selectedNames.length === 0
      ? '未選取零件'
      : selectedNames.length === 1
      ? selectedNames[0]
      : `已選取 ${selectedNames.length} 個零件`;

  return (
    <footer className="status-bar">
      <div className="status-group">
        <span className="status-item">
          <strong>檔案：</strong>
          {filename || '尚未載入'}
        </span>
        <span className="status-divider" />
        <span className="status-item">
          <strong>載入時間：</strong>
          {loadTimeMs !== null ? `${Math.round(loadTimeMs)} ms` : '—'}
        </span>
        <span className="status-divider" />
        <span className="status-item">
          <strong>三角面總數：</strong>
          {totalTriangles.toLocaleString()}
        </span>
        <span className="status-divider" />
        <span className="status-item" title={selectedNames.join(', ')}>
          <strong>選取：</strong>
          {selectedLabel}
        </span>
      </div>

      <div className="status-hint">{modeHint}</div>
    </footer>
  );
};
