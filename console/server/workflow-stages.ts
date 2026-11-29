export const workflowStages = ["Planning", "Approval", "Coding", "Validation", "Review", "Delivery", "Publication", "CI"] as const;
const aliases: Record<string, string[]> = {
  Planning: ["Plan comment"],
  Approval: ["AwaitingApproval"],
  Repair: ["CI repair"],
};

export function stageMembers(stage: string) {
  return [stage, ...(Object.hasOwn(aliases, stage) ? aliases[stage] : [])];
}

export function canonicalStage(stage: string) {
  return Object.entries(aliases).find(([, members]) => members.includes(stage))?.[0] ?? stage;
}
