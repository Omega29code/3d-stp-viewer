import React, { useState } from 'react';
import { X } from 'lucide-react';

interface ExportStpModalProps {
  open: boolean;
  filename: string;
  exporting: boolean;
  onClose: () => void;
  onConfirm: (includeHidden: boolean) => void;
}

export const ExportStpModal: React.FC<ExportStpModalProps> = ({
  open,
  filename,
  exporting,
  onClose,
  onConfirm,
}) => {
  const [includeHidden, setIncludeHidden] = useState(false);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>匯出修改後 STP</span>
          <button className="icon-btn" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="modal-body">
          <p>
            將目前模型（<strong>{filename}</strong>）的零件移動、旋轉與顏色設定套用並匯出為標準 STEP (.stp) 檔案。
          </p>
          <label className="modal-checkbox-row">
            <input
              type="checkbox"
              checked={includeHidden}
              onChange={(e) => setIncludeHidden(e.target.checked)}
              style={{ width: 15, height: 15, accentColor: '#2563eb' }}
            />
            <span>是否包含隱藏零件</span>
          </label>
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" disabled={exporting} onClick={onClose}>
            取消
          </button>
          <button
            className="btn-primary"
            disabled={exporting}
            onClick={() => onConfirm(includeHidden)}
          >
            {exporting ? '匯出中...' : '確認匯出'}
          </button>
        </div>
      </div>
    </div>
  );
};
