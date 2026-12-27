import type { ReactElement } from "react";
import { Handle, Position, type NodeProps, type Node } from "@xyflow/react";
import { useTranslation } from "react-i18next";
import type { WorkflowNodeData } from "../../../utils/workflowGraph";
import { insertNeighborClass, runStatusClass } from "./runStatus";

/**
 * A node that runs a script carried IN the node itself (no library command).
 * Target handle on the left, single `out` source handle on the right. The
 * title shows a short preview of the script, or an empty-state hint.
 */
export function InlineNode({ data }: NodeProps<Node<WorkflowNodeData>>): ReactElement {
  const { t } = useTranslation();
  const script = (data.inline?.script ?? "").trim();
  // One-line preview, truncated, so a multi-line script stays compact.
  const firstLine = script.split("\n")[0] ?? "";
  const preview =
    firstLine.length > 28 ? `${firstLine.slice(0, 28)}…` : firstLine;

  return (
    <div
      className={`wf-node wf-node--inline${runStatusClass(
        data.runStatus,
      )}${insertNeighborClass(data.insertNeighbor)}`}
    >
      <Handle type="target" position={Position.Left} />
      <div className="wf-node__kind">{t("editor.nodes.inline")}</div>
      <div className="wf-node__title">
        {preview === "" ? t("editor.nodes.inlineEmpty") : preview}
      </div>
      <Handle type="source" position={Position.Right} id="out" />
    </div>
  );
}
