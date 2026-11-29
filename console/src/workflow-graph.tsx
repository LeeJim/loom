import {
  Background, Controls, Handle, MarkerType, Position, ReactFlow,
  type Edge, type Node, type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { canonicalStage, workflowStages } from "../server/workflow-stages";
import { labels } from "./ui";

type StepState = "visited" | "current" | "failed" | "pending";
const states: Record<StepState, string> = { visited: "已走", current: "当前", failed: "异常", pending: "未走" };
type Step = Node<{ label: string; count: number; state: StepState; selected: boolean; select: () => void }, "workflowStep">;

export const workflowLabel = (stage: string) => labels[stage] || (stage === "Approval" ? "方案审批" : stage);

function StepNode({ data }: NodeProps<Step>) {
  return <div className="workflow-flow-node" data-state={data.state}>
    <Handle type="target" position={Position.Left} />
    <Handle type="source" position={Position.Right} />
    <Handle type="source" position={Position.Bottom} id="down" style={{ left: "35%" }} />
    <Handle type="target" position={Position.Bottom} id="return" style={{ left: "65%" }} />
    <Handle type="target" position={Position.Top} id="top-in" style={{ left: "35%" }} />
    <Handle type="source" position={Position.Top} id="top-out" style={{ left: "65%" }} />
    <button className="workflow-flow-step nodrag nopan" aria-pressed={data.selected} onClick={data.select}>
      <strong>{data.label}</strong>
      <small>{states[data.state]} · {data.count} 次执行</small>
    </button>
  </div>;
}
const nodeTypes = { workflowStep: StepNode };

export function WorkflowGraph({ counts, transitions, selected, current, failure, choose, reached }: {
  counts: Map<string, number>;
  transitions: { source: string; target: string }[];
  selected: string;
  current: string | null;
  failure: boolean;
  choose: (stage: string) => void;
  reached: ReadonlySet<string>;
}) {
  const known = new Set<string>([...workflowStages, "Repair"]);
  const extra = [...new Set([...counts.keys(), ...(current ? [current] : [])])].filter(stage => !known.has(stage));
  function card(stage: string, x: number, y: number): Step {
    const walked = reached.has(stage) || (counts.get(stage) || 0) > 0;
    return {
      id: stage, type: "workflowStep", position: { x, y }, width: 132,
      data: { label: workflowLabel(stage), count: counts.get(stage) || 0,
        state: stage === current ? failure ? "failed" : "current" : walked ? "visited" : "pending",
        selected: selected === stage, select: () => choose(stage) },
      draggable: false, selectable: false, connectable: false, focusable: false,
    };
  }
  const spacing = 166;
  const nodes = [
    ...workflowStages.map((stage, index) => card(stage, index * spacing, 0)),
    card("Repair", 3 * spacing, 122),
    ...extra.map((stage, index) => card(stage, (index + 4) * spacing, 122)),
  ];
  const visibleStages = new Set(nodes.map(node => node.id));
  const recorded = transitions.map(({ source, target }) => ({
    source: canonicalStage(source), target: canonicalStage(target),
  })).filter(({ source, target }) => source !== target && visibleStages.has(source) && visibleStages.has(target));
  const visited = new Set(recorded.map(edge => edge.source + ":" + edge.target));
  const edges: Edge[] = [];

  function arrow(source: string, target: string, pair: Partial<Edge> = {}) {
    const id = source + ":" + target;
    if (edges.some(edge => edge.id === id)) return;
    const walked = visited.has(id);
    const stroke = walked ? "#228162" : "#a1a1aa";
    edges.push({ id, source, target, type: "smoothstep", selectable: false, focusable: false,
      style: { stroke, strokeWidth: walked ? 2 : 1.5, strokeDasharray: walked ? undefined : "4 4" },
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke }, ...pair });
  }
  for (let i = 1; i < workflowStages.length; i++) arrow(workflowStages[i - 1], workflowStages[i]);
  arrow("Validation", "Repair", { sourceHandle: "down", targetHandle: "top-in" });
  arrow("Repair", "Validation", { sourceHandle: "top-out", targetHandle: "return" });
  for (const { source, target } of recorded) {
    arrow(source, target, { sourceHandle: "top-out", targetHandle: "top-in" });
  }
  return <>
    <div className="workflow-flow-scroll">
      <div className="workflow-flow-canvas" role="region" aria-label="任务编排流程图">
        <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView
          fitViewOptions={{ padding: 0.07, maxZoom: 1 }} minZoom={0.4} maxZoom={1.8}
          nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
          zoomOnScroll={false} panOnScroll={false} preventScrolling={false}>
          <Background gap={18} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
    <div className="workflow-flow-legend" aria-label="节点状态说明">
      {Object.entries(states).map(([state, text]) => <span key={state} data-state={state}>{text}</span>)}
      <small>实线为已记录的转移，虚线为预设路径</small>
    </div>
  </>;
}
