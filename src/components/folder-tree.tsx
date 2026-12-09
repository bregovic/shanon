"use client";
/**
 * Strom složek vedle seznamu (`ObjectDef.tree`): výběr složky filtruje seznam na složku i podsložky,
 * soubory puštěné na složku se nahrají do ní (`ObjectDef.fileDrop`).
 */
import { useMemo, useState } from "react";
import { Tree, TreeItem, TreeItemLayout, makeStyles, tokens } from "@fluentui/react-components";
import { Folder20Regular, FolderOpen20Regular, Library20Regular } from "@fluentui/react-icons";

export interface TreeNode {
  id: string;
  path: string;
  name: string;
  parentId: string | null;
}

const useStyles = makeStyles({
  panel: {
    width: "260px",
    flexShrink: 0,
    overflowY: "auto",
    maxHeight: "calc(100vh - 190px)",
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingRight: "8px",
    "@media (max-width: 700px)": { width: "100%", maxHeight: "220px", borderRight: "none", borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, paddingRight: 0 },
  },
  selected: { backgroundColor: tokens.colorBrandBackground2, fontWeight: tokens.fontWeightSemibold },
  over: { outline: `2px dashed ${tokens.colorBrandStroke1}` },
});

export function FolderTree({
  nodes,
  selected,
  onSelect,
  onDropFiles,
  allLabel,
}: {
  nodes: TreeNode[];
  selected: string | null;
  onSelect: (node: TreeNode | null) => void;
  /** soubory puštěné na složku (null = bez složky) */
  onDropFiles?: (folderId: string | null, files: File[]) => void;
  allLabel: string;
}) {
  const s = useStyles();
  const [over, setOver] = useState<string | null>(null);
  const children = useMemo(() => {
    const m = new Map<string | null, TreeNode[]>();
    const ids = new Set(nodes.map((n) => n.id));
    for (const n of nodes) {
      const k = n.parentId && ids.has(n.parentId) ? n.parentId : null;
      m.set(k, [...(m.get(k) ?? []), n]);
    }
    return m;
  }, [nodes]);
  const drop = (id: string | null) =>
    onDropFiles
      ? {
          onDragOver: (e: React.DragEvent) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            e.stopPropagation();
            setOver(id ?? "");
          },
          onDragLeave: () => setOver(null),
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setOver(null);
            if (e.dataTransfer.files.length) onDropFiles(id, [...e.dataTransfer.files]);
          },
        }
      : {};
  const render = (parent: string | null) =>
    (children.get(parent) ?? []).map((n) => {
      const kids = children.get(n.id);
      return (
        <TreeItem key={n.id} itemType={kids?.length ? "branch" : "leaf"} value={n.id}>
          <TreeItemLayout
            iconBefore={selected === n.id ? <FolderOpen20Regular /> : <Folder20Regular />}
            className={`${selected === n.id ? s.selected : ""} ${over === n.id ? s.over : ""}`}
            onClick={() => onSelect(n)}
            title={n.path}
            {...drop(n.id)}
          >
            {n.name}
          </TreeItemLayout>
          {kids?.length ? <Tree>{render(n.id)}</Tree> : null}
        </TreeItem>
      );
    });
  // rozbalené první dvě úrovně
  const open = nodes.filter((n) => !n.path.includes(".") || n.path.split(".").length < 2).map((n) => n.id);
  return (
    <div className={s.panel}>
      <Tree aria-label={allLabel} defaultOpenItems={open} size="small">
        <TreeItem itemType="leaf" value="">
          <TreeItemLayout iconBefore={<Library20Regular />} className={`${selected === null ? s.selected : ""} ${over === "" ? s.over : ""}`} onClick={() => onSelect(null)} {...drop(null)}>
            {allLabel}
          </TreeItemLayout>
        </TreeItem>
        {render(null)}
      </Tree>
    </div>
  );
}
