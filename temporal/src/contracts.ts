export type Issue = { repository: string; number: number };
export type Artifact = { ref: string; sha256: string };
export type Plan = { version: number; baseSha: string; artifact: Artifact };
export type PublishedPlan = { commentId: number; url: string };
export type Directive = {
  id: number;
  actorId: number;
  version: number;
  kind: "approve" | "feedback";
};
export type Validation = { ok: true; evidence: Artifact } | { ok: false; evidence: Artifact };
export type Draft = { number: number; headSha: string; url: string };
export type RevisionTarget = Draft & { branch: string };
export type Revision = { context: Artifact; baseSha: string; target?: RevisionTarget; needsApproval: boolean; commentIds: number[]; relatedPull: Draft };
export type CiResult = { runId: number; attempt: number; pr: number; headSha: string; conclusion: string };

export interface Activities {
  draftPlan(issue: Issue, version: number, previous?: Plan, feedback?: Directive[], revision?: Revision): Promise<Plan>;
  postPlan(issue: Issue, plan: Plan): Promise<PublishedPlan>;
  recheckApproval(issue: Issue, plan: Plan, published: PublishedPlan, approval: Directive, revision?: Revision):
    Promise<"valid" | "stale" | "revoked">;
  code(issue: Issue, plan: Plan, revision?: Revision): Promise<Artifact>;
  validate(issue: Issue, patch: Artifact, revision?: Revision): Promise<Validation>;
  repair(issue: Issue, plan: Plan, patch: Artifact, evidence: Artifact, revision?: Revision): Promise<Artifact>;
  reviewPatch(issue: Issue, patch: Artifact, revision?: Revision): Promise<Artifact>;
  publish(issue: Issue, plan: Plan, patch: Artifact, revision?: Revision): Promise<Draft | null>;
  prepareRevision(issue: Issue, trigger: Directive, plan: Plan, draft: Draft, ci?: CiResult): Promise<Revision>;
  reportRevision(issue: Issue, trigger: Directive, outcome: { draft?: Draft; failed?: true; ci?: CiResult }): Promise<void>;
  recordCi(issue: Issue, draft: Draft, result: CiResult): Promise<void>;
}
