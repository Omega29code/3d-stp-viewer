import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Search,
  Trash2,
} from 'lucide-react';
import type { MarkupItem, PartVisualState, TreeNode } from '../types/cad';

interface ModelTreePanelProps {
  tree: TreeNode[];
  visualStates: Record<string, PartVisualState>;
  selectedPartIds: string[];
  markups: MarkupItem[];
  onSelectParts: (partIds: string[], ctrlKey: boolean) => void;
  onTogglePartsVisibility: (partIds: string[], visible: boolean) => void;
  onShowAllParts: () => void;
  onContextMenu: (x: number, y: number, partIds: string[], label: string) => void;
  onFocusMarkup: (markup: MarkupItem) => void;
  onUpdateMarkupText: (id: string, text: string) => void;
  onDeleteMarkup: (id: string) => void;
}

function collectDescendantPartIds(node: TreeNode): string[] {
  const ids: string[] = [];
  if (node.part_id) ids.push(node.part_id);
  for (const ch of node.children || []) {
    ids.push(...collectDescendantPartIds(ch));
  }
  return ids;
}

function collectAllNodeIds(nodes: TreeNode[]): string[] {
  const ids: string[] = [];
  for (const n of nodes) {
    ids.push(n.id);
    if (n.children?.length) ids.push(...collectAllNodeIds(n.children));
  }
  return ids;
}

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  if (!query) return nodes;
  const q = query.toLowerCase();
  const out: TreeNode[] = [];
  for (const n of nodes) {
    const matchSelf = n.name.toLowerCase().includes(q);
    const filteredChildren = filterTree(n.children || [], query);
    if (matchSelf || filteredChildren.length > 0) {
      out.push({
        ...n,
        children: matchSelf ? n.children : filteredChildren,
      });
    }
  }
  return out;
}

export const ModelTreePanel: React.FC<ModelTreePanelProps> = ({
  tree,
  visualStates,
  selectedPartIds,
  markups,
  onSelectParts,
  onTogglePartsVisibility,
  onShowAllParts,
  onContextMenu,
  onFocusMarkup,
  onUpdateMarkupText,
  onDeleteMarkup,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [panelWidth, setPanelWidth] = useState(280);
  const [isResizing, setIsResizing] = useState(false);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [bottomTab, setBottomTab] = useState<'tree' | 'markups'>('tree');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set(collectAllNodeIds(tree)));
  const [editingMarkupId, setEditingMarkupId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  useEffect(() => {
    return () => {
      resizeCleanupRef.current?.();
    };
  }, []);

  const handleStartResize = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = panelWidth;
    setIsResizing(true);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';

    const onMove = (ev: MouseEvent) => {
      const next = Math.max(180, Math.min(620, startWidth + (ev.clientX - startX)));
      setPanelWidth(next);
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      setIsResizing(false);
      resizeCleanupRef.current = null;
    };

    const onUp = () => cleanup();
    resizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // Auto-expand top levels when a new model tree arrives
  useMemo(() => {
    setExpandedIds(new Set(collectAllNodeIds(tree)));
  }, [tree]);

  const filteredTree = useMemo(() => filterTree(tree, search.trim()), [tree, search]);
  const selectedSet = useMemo(() => new Set(selectedPartIds), [selectedPartIds]);

  if (collapsed) {
    return (
      <aside className="left-panel collapsed">
        <div className="panel-header" style={{ justifyContent: 'center', padding: 0 }}>
          <button
            className="icon-btn"
            title="展開左側導覽面板"
            onClick={() => setCollapsed(false)}
          >
            <PanelLeftOpen size={15} />
          </button>
        </div>
      </aside>
    );
  }

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const hasChildren = (node.children?.length ?? 0) > 0;
    const isExpanded = search.trim() ? true : expandedIds.has(node.id);
    const partIds = collectDescendantPartIds(node);
    const visCount = partIds.filter((pid) => visualStates[pid]?.visible !== false).length;
    const allVisible = partIds.length > 0 && visCount === partIds.length;
    const someVisible = visCount > 0 && visCount < partIds.length;
    const isSelected = node.part_id
      ? selectedSet.has(node.part_id)
      : partIds.length > 0 && partIds.every((id) => selectedSet.has(id));
    const displayColor = node.part_id
      ? visualStates[node.part_id]?.color || node.color || '#94a3b8'
      : null;

    return (
      <React.Fragment key={node.id}>
        <div
          className={`tree-row ${isSelected ? 'selected' : ''} ${visCount === 0 ? 'hidden-node' : ''}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          onClick={(e) => {
            if (partIds.length > 0) {
              onSelectParts(partIds, e.ctrlKey || e.metaKey);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (partIds.length > 0) {
              onContextMenu(e.clientX, e.clientY, partIds, node.name);
            }
          }}
        >
          <span
            className="tree-toggle"
            onClick={(e) => {
              e.stopPropagation();
              if (hasChildren) toggleExpand(node.id);
            }}
          >
            {hasChildren ? (
              isExpanded ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )
            ) : null}
          </span>

          <input
            type="checkbox"
            className="tree-checkbox"
            checked={allVisible}
            ref={(el) => {
              if (el) el.indeterminate = someVisible;
            }}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              if (partIds.length > 0) {
                onTogglePartsVisibility(partIds, e.target.checked);
              }
            }}
            title={allVisible ? '隱藏此項目' : '顯示此項目'}
          />

          {hasChildren ? (
            isExpanded ? (
              <FolderOpen size={13} color="#d97706" style={{ flexShrink: 0 }} />
            ) : (
              <Folder size={13} color="#d97706" style={{ flexShrink: 0 }} />
            )
          ) : (
            <Box size={13} color="#2563eb" style={{ flexShrink: 0 }} />
          )}

          {displayColor && (
            <span className="tree-color-dot" style={{ background: displayColor }} />
          )}

          <span className="tree-name" title={node.name}>
            {node.name}
          </span>
        </div>

        {hasChildren && isExpanded && node.children.map((ch) => renderNode(ch, depth + 1))}
      </React.Fragment>
    );
  };

  return (
    <aside
      className={`left-panel ${isResizing ? 'resizing' : ''}`}
      style={{ width: panelWidth }}
    >
      <div
        className="left-panel-resizer"
        onMouseDown={handleStartResize}
        title="拖曳調整組件結構樹寬度"
      />
      <div className="panel-header">
        <span>{bottomTab === 'tree' ? '組件結構樹' : `3D 空間標註 (${markups.length})`}</span>
        <button
          className="icon-btn"
          title="收合左側面板"
          onClick={() => setCollapsed(true)}
        >
          <PanelLeftClose size={15} />
        </button>
      </div>

      {bottomTab === 'tree' ? (
        <>
          <div className="left-panel-toolbar">
            <div className="search-box">
              <Search size={13} />
              <input
                type="text"
                className="search-input"
                placeholder="搜尋零件名稱..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="tree-quick-actions">
              <button
                className="tree-quick-btn"
                onClick={() => setExpandedIds(new Set(collectAllNodeIds(tree)))}
              >
                全部展開
              </button>
              <button className="tree-quick-btn" onClick={() => setExpandedIds(new Set())}>
                全部收合
              </button>
              <button className="tree-quick-btn" onClick={onShowAllParts}>
                全部顯示
              </button>
            </div>
          </div>

          <div className="tree-scroll">
            {filteredTree.length === 0 ? (
              <div style={{ padding: 14, textAlign: 'center', color: '#64748b', fontSize: 11.5 }}>
                {tree.length === 0 ? '尚未載入任何模型' : '無符合搜尋條件的零件'}
              </div>
            ) : (
              filteredTree.map((node) => renderNode(node, 0))
            )}
          </div>
        </>
      ) : (
        <div className="tree-scroll">
          {markups.length === 0 ? (
            <div style={{ padding: 16, textAlign: 'center', color: '#64748b', fontSize: 11.5, lineHeight: 1.6 }}>
              尚無 3D 空間標註。
              <br />
              請至「量測與工具 → 3D 空間標註」點擊模型新增。
            </div>
          ) : (
            <div className="markup-list">
              {markups.map((mk, idx) => (
                <div
                  key={mk.id}
                  className="markup-card"
                  onClick={() => onFocusMarkup(mk)}
                >
                  <div className="markup-card-header">
                    <span style={{ fontWeight: 700, color: '#b45309' }}>
                      #{idx + 1} · {mk.partName || '空間點'}
                    </span>
                    <div style={{ display: 'flex', gap: 2 }}>
                      <button
                        className="icon-btn"
                        title="編輯標註內容"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingMarkupId(mk.id);
                          setEditingText(mk.text);
                        }}
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        className="icon-btn"
                        title="刪除標註"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteMarkup(mk.id);
                        }}
                      >
                        <Trash2 size={12} color="#dc2626" />
                      </button>
                    </div>
                  </div>
                  {editingMarkupId === mk.id ? (
                    <div onClick={(e) => e.stopPropagation()}>
                      <textarea
                        className="markup-edit-input"
                        value={editingText}
                        autoFocus
                        onChange={(e) => setEditingText(e.target.value)}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4, marginTop: 4 }}>
                        <button
                          className="tree-quick-btn"
                          style={{ flex: 'none', padding: '0 8px' }}
                          onClick={() => setEditingMarkupId(null)}
                        >
                          取消
                        </button>
                        <button
                          className="tree-quick-btn"
                          style={{
                            flex: 'none',
                            padding: '0 8px',
                            background: '#2563eb',
                            color: '#fff',
                            borderColor: '#2563eb',
                          }}
                          onClick={() => {
                            onUpdateMarkupText(mk.id, editingText.trim() || '標註');
                            setEditingMarkupId(null);
                          }}
                        >
                          儲存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="markup-card-text">{mk.text}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="left-panel-bottom-tabs">
        <button
          className={`bottom-tab-btn ${bottomTab === 'tree' ? 'active' : ''}`}
          onClick={() => setBottomTab('tree')}
        >
          <Box size={13} />
          零件樹
        </button>
        <button
          className={`bottom-tab-btn ${bottomTab === 'markups' ? 'active' : ''}`}
          onClick={() => setBottomTab('markups')}
        >
          <Pin size={13} />
          3D 標註 ({markups.length})
        </button>
      </div>
    </aside>
  );
};
