import { ActivityFailure, ChildWorkflowFailure, ApplicationFailure, condition, defineQuery, defineSignal, executeChild, patched, proxyActivities, setHandler, workflowInfo } from "@temporalio/workflow";
import type { Activities, Artifact, CiResult, Directive, Draft, Issue, Plan, Revision } from "./contracts.js";

export const directive = defineSignal<[Directive]>("loom.directive");
export const publicationRequested = defineSignal("loom.publication.requested");
export const ciCompleted = defineSignal<[CiResult]>("loom.ci.completed");
export const issueClosed = defineSignal("loom.issue.closed");
export const status = defineQuery<IssueStatus>("loom.status");
export type IssueStatus = {
  stage: "planning" | "approval" | "coding" | "validation" | "repair" | "publication" | "ci" | "revision" | "done";
  version: number;
  commentId?: number;
  draft?: Draft;
};

const activities = proxyActivities<Activities>({
  startToCloseTimeout: "6 minutes",
  scheduleToCloseTimeout: "30 minutes",
  retry: { maximumAttempts: 3 },
});

export async function implementIssue(issue: Issue, plan: Plan, revision?: Revision): Promise<Artifact> {
  let patch = await activities.code(issue, plan, revision);
  const validation = await activities.validate(issue, patch, revision);
  if (!validation.ok) {
    patch = await activities.repair(issue, plan, patch, validation.evidence, revision);
    if (!(await activities.validate(issue, patch, revision)).ok) {
      throw ApplicationFailure.nonRetryable("Patch failed validation after repair");
    }
  }
  return activities.reviewPatch(issue, patch, revision);
}

export async function issueWorkflow(issue: Issue): Promise<{ draft?: Draft; ci?: CiResult }> {
  const state: IssueStatus = { stage: "planning", version: 0 };
  const directives = new Map<number, Directive>();
  const seenDirectives = new Set<number>();
  const seenCi = new Set<string>();
  const ciResults = new Map<string, CiResult>();
  let publishGeneration = 0;
  let closed = false;
  setHandler(issueClosed, () => { closed = true; });
  setHandler(status, () => state);
  setHandler(directive, event => {
    if (event.version < state.version || seenDirectives.has(event.id)) return;
    seenDirectives.add(event.id);
    directives.set(event.id, event);
  });
  setHandler(publicationRequested, () => { publishGeneration++; });
  setHandler(ciCompleted, event => {
    const key = `${event.runId}:${event.attempt}:${event.pr}:${event.headSha}`;
    if (!seenCi.has(key)) {
      seenCi.add(key);
      ciResults.set(key, event);
    }
  });

  const revisionsEnabled = patched("issue-feedback-revisions");
  let plan: Plan | undefined;
  let feedback: Directive[] = [];
  let revision: Revision | undefined;
  let trigger: Directive | undefined;
  let ci: CiResult | undefined;
  const knownDrafts = new Map<string, Draft>();
  const revisionTriggers = new Map<string, Directive>();
  const conclusions = new Map<string, CiResult>();
  const draftKey = (pr: number, head: string) => `${pr}:${head}`;
  async function report(request: Directive, published?: Draft, result?: CiResult) {
    try {
      await activities.reportRevision(issue, request, published ? { draft: published, ...(result ? { ci: result } : {}) } : { failed: true });
    } catch {
      // The failed report is recorded as an Activity attempt. Keep listening for further feedback.
    }
  }
  let patch!: Artifact;
  while (!closed) {
    if (!revision || revision.needsApproval) {
      state.stage = "planning";
      state.version++;
      state.commentId = undefined;
      plan = await activities.draftPlan(issue, state.version, plan, feedback, ...(revision ? [revision] : []));
      feedback = [];
      const published = await activities.postPlan(issue, plan);
      state.commentId = published.commentId;
      state.stage = "approval";

      const current = () => [...directives.values()]
        .filter(item => item.version === state.version && item.id > published.commentId)
        .sort((a, b) => a.id - b.id);
      for (;;) {
        await condition(() => closed || current().length > 0);
        if (closed) return { draft: state.draft, ci };
        const candidates = current();
        feedback = candidates.filter(item => item.kind === "feedback");
        if (feedback.length) break;
        const approval = candidates[0];
        directives.delete(approval.id);
        const check = await activities.recheckApproval(issue, plan, published, approval, ...(revision ? [revision] : []));
        if (check === "stale") {
          if (revision && trigger && state.draft) {
            revision = await activities.prepareRevision(issue, trigger, plan, state.draft, ci);
            revision = { ...revision, needsApproval: true };
          }
          break;
        }
        if (check !== "valid" || current().some(item => item.kind === "feedback")) continue;
        state.stage = "coding";
        break;
      }
      for (const item of directives.values()) {
        if (item.version <= state.version) directives.delete(item.id);
      }
      if (state.stage !== "coding") continue;
    } else {
      state.stage = "coding";
    }
    if (!plan) throw new Error("Missing approved plan");
    const approved = revision ? { ...plan, baseSha: revision.baseSha } : plan;
    if (revisionsEnabled) {
      let publication: Draft | undefined;
      try {
        patch = await executeChild(implementIssue, {
          workflowId: trigger
            ? `${workflowInfo().workflowId}/implementation/feedback/${trigger.id}/${state.version}`
            : `${workflowInfo().workflowId}/implementation/plan/${state.version}`,
          args: [issue, approved, revision],
        });
        if (closed) return { draft: state.draft, ci };
        state.stage = "publication";
        const published = await activities.publish(issue, approved, patch, ...(revision ? [revision] : []));
        if (!published) return { draft: state.draft, ci };
        state.draft = published;
        const key = draftKey(published.number, published.headSha);
        knownDrafts.set(key, published);
        if (trigger) revisionTriggers.set(key, trigger);
        ci = undefined;
        publication = published;
      } catch (error) {
        if (!trigger) {
          const failure = error instanceof ActivityFailure ? error.cause :
            error instanceof ChildWorkflowFailure && error.cause instanceof ActivityFailure ? error.cause.cause : undefined;
          if (failure instanceof ApplicationFailure && failure.type === "PlanBaseChanged") continue;
          throw error;
        }
      }
      if (trigger) await report(trigger, publication);
      revision = undefined;
      trigger = undefined;
      state.stage = "ci";
      for (;;) {
        await condition(() => closed || ciResults.size > 0 || [...directives.values()].some(item => item.kind === "feedback"));
        for (const [eventKey, result] of ciResults) {
          ciResults.delete(eventKey);
          const key = draftKey(result.pr, result.headSha);
          const draft = knownDrafts.get(key);
          if (draft) {
            await activities.recordCi(issue, draft, result);
            const request = revisionTriggers.get(key);
            if (request) await report(request, draft, result);
            const previous = conclusions.get(key);
            if (!previous || result.runId > previous.runId ||
                (result.runId === previous.runId && result.attempt >= previous.attempt)) {
              conclusions.set(key, result);
              if (draft === state.draft) ci = result;
            }
          }
        }
        if (closed) {
          state.stage = "done";
          return { draft: state.draft, ci };
        }
        const next = [...directives.values()].filter(item => item.kind === "feedback").sort((a, b) => a.id - b.id)[0];
        if (!next || !state.draft) continue;
        directives.delete(next.id);
        state.stage = "revision";
        try {
          revision = await activities.prepareRevision(issue, next, plan, state.draft, ci);
          trigger = next;
          break;
        } catch {
          await report(next);
          state.stage = "ci";
        }
      }
      continue;
    }
    if (state.stage === "coding") {
      try {
        patch = await activities.code(issue, plan);
        break;
      } catch (error) {
        if (!(error instanceof ActivityFailure && error.cause instanceof ApplicationFailure &&
              error.cause.type === "PlanBaseChanged")) throw error;
      }
    }
  }

  if (closed || !plan) return { draft: state.draft, ci };
  state.stage = "validation";
  let validation = await activities.validate(issue, patch);
  if (!validation.ok) {
    state.stage = "repair";
    patch = await activities.repair(issue, plan, patch, validation.evidence);
    state.stage = "validation";
    validation = await activities.validate(issue, patch);
    if (!validation.ok) throw ApplicationFailure.nonRetryable("Patch failed validation after repair");
  }

  state.stage = "publication";
  if (patched("publish-approved-plan-by-default")) {
    const draft = await activities.publish(issue, plan, patch);
    if (!draft) throw ApplicationFailure.nonRetryable("Issue is closed; draft publication skipped");
    state.draft = draft;
  } else {
    // Preserve the recorded command order for executions started by the older workflow.
    await condition(() => publishGeneration > 0);
    for (;;) {
      const seen = publishGeneration;
      const draft = await activities.publish(issue, plan, patch);
      if (draft) {
        state.draft = draft;
        break;
      }
      await condition(() => publishGeneration !== seen);
    }
  }
  const draft = state.draft;
  state.stage = "ci";
  const matchingCi = () => [...ciResults.values()].find(item => item.pr === draft.number && item.headSha === draft.headSha);
  await condition(() => matchingCi() !== undefined);
  ci = matchingCi()!;
  await activities.recordCi(issue, draft, ci);
  state.stage = "done";
  return { draft, ci };
}
