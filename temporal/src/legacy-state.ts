import { DatabaseSync } from "node:sqlite";

export function legacyInventory(database: string) {
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    return db.prepare(`
      WITH inventory AS (
      SELECT jobs.number AS issueNumber,
             jobs.stage,
             jobs.last_error IS NOT NULL AS hasJobError,
             plan.plan_id AS planId,
             plan.state AS planState,
             plan.base_sha AS planBaseSha,
             plan.approval_comment_id AS approvalCommentId,
             publish.approved AS publicationApproved,
             pr.pr_number AS prNumber,
             pr.head_sha AS prHeadSha,
             EXISTS (
               SELECT 1 FROM workflow_executions AS execution
               WHERE execution.issue_number = jobs.number AND execution.status = 'running'
             ) AS hasRunningExecution,
             ci.run_id AS ciRunId,
             ci.conclusion AS ciConclusion
      FROM jobs
      LEFT JOIN issue_plans AS plan ON plan.issue_number = jobs.number
      LEFT JOIN publication_approvals AS publish ON publish.issue_number = jobs.number
      LEFT JOIN pr_deliveries AS pr ON pr.issue_number = jobs.number
      LEFT JOIN ci_validations AS ci ON ci.run_id = (
        SELECT run_id FROM ci_validations
        WHERE issue_number = jobs.number AND pr_head = pr.head_sha
        ORDER BY run_id DESC LIMIT 1
      )
      )
      SELECT inventory.*,
             CASE
               WHEN hasRunningExecution THEN 'drain-legacy-execution'
               WHEN prNumber IS NOT NULL THEN 'reconcile-existing-pr'
               WHEN hasJobError THEN 'review-legacy-error'
               WHEN approvalCommentId IS NOT NULL OR planState = 'approved'
                    OR publicationApproved = 1 THEN 'review-legacy-authorization'
               WHEN planId IS NOT NULL THEN 'reconcile-existing-plan'
               WHEN stage = 'Planning' THEN 'check-github-before-start'
               ELSE 'manual-review'
             END AS cutoverAction
      FROM inventory
      ORDER BY issueNumber
    `).all();
  } finally {
    db.close();
  }
}
