import { useState } from "react";
import { Link, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { api, ApiError, repository, type Session, type Timeline } from "./api";
import { Badge, Empty, labels, Page, Panel, ReadState, Refresh, time, useResource } from "./ui";
import { canonicalStage, workflowStages } from "../server/workflow-stages";
import { stageAttempts } from "./workflow-attempts";
import { WorkflowGraph, workflowLabel } from "./workflow-graph";
import { WorkflowPayload } from "./workflow-payload";

type Workflow = {
  job: {
    number: number; title: string; stage: string; last_error: string | null;
    pr_url: string | null; latest_stage: string | null; ci_conclusion: string | null; plan_state: string | null; manual_status: string | null; publication_status: string | null;
    publication_error: string | null; plan_id: string | null; plan_error: string | null;
    comment_url: string | null; manual_allowed: number;
  } | null;
  executions: Timeline[];
  nextBefore: number | null;
  counts: { stage: string; attempts: number }[];
  transitions: { source: string; target: string }[];
  temporalCounts: { stage: string; attempts: number }[];
  temporalNextBefore: number | null;
  temporal: { id: number; workflow_id: string; activity: string; attempt: number; status: string;
    inputs: unknown; output: unknown; started_at: string; finished_at: string | null }[];
  temporalUnavailable: boolean;
};

function seconds(start: string | null, finish: string | null) {
  if (!start || !finish) return null;
  const parse = (value: string) => Date.parse(value.includes("T") ? value : value.replace(" ", "T") + "Z");
  const elapsed = (parse(finish) - parse(start)) / 1000;
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

function duration(value: number | null) {
  if (value === null) return "未记录耗时";
  return value < 60 ? `${value} 秒` : `${Math.floor(value / 60)} 分 ${value % 60} 秒`;
}

function Evidence({ items }: { items: Timeline["artifacts"] }) {
  return <>{items.map(artifact => <div key={artifact.id} className="audit-body">
    <strong>{artifact.direction === "input" ? "输入" : "输出"} · {time(artifact.recorded_at)}</strong>
    <WorkflowPayload value={artifact.payload} />
  </div>)}</>;
}

export function IssueWorkflow() {
  const { issue } = useParams();
  const [params, setParams] = useSearchParams();
  const before = params.get("before");
  const temporalBefore = params.get("temporalBefore");
  const valid = Boolean(issue && /^[1-9]\d{0,14}$/.test(issue));
  const session = useOutletContext<Session | undefined>();
  const base = new URLSearchParams({ view: "workflow", issue: issue || "" });
  const overview = useResource<Workflow>(valid ? "snapshot?" + base : null, 15000);
  const job = overview.data?.job;
  const counts = new Map<string, number>();
  for (const row of [...overview.data?.counts || [], ...overview.data?.temporalCounts || []]) {
    const stage = canonicalStage(row.stage);
    counts.set(stage, (counts.get(stage) || 0) + row.attempts);
  }
  const latestActivity = overview.data?.temporal[0];
  const activeActivity = latestActivity && ["running", "failed"].includes(latestActivity.status)
    ? canonicalStage(latestActivity.activity) : null;
  const failureStage = job?.publication_status === "failed"
    ? "Publication" : job?.stage === "Stopped" ? canonicalStage(job.latest_stage || "Planning") : null;
  const ciFailure = Boolean(job?.pr_url && job.ci_conclusion && !["success", "skipped", "neutral"].includes(job.ci_conclusion));
  const current = failureStage || (job?.pr_url ? (job.ci_conclusion && !ciFailure ? null : "CI")
    : job?.publication_status === "running" || (job?.stage === "Delivery" && job.plan_state === "approved")
      ? "Publication" : job ? canonicalStage(job.stage) : activeActivity);
  const reached = new Set<string>();
  if (job?.plan_state === "approved" || job?.comment_url) reached.add("Approval");
  if (job?.pr_url) reached.add("Publication");
  if (job?.ci_conclusion) reached.add("CI");
  const selected = params.get("stage") || current || (job?.ci_conclusion ? "CI" :
    [...workflowStages, "Repair", ...counts.keys()].find(stage => counts.has(stage)) || "Planning");
  const query = new URLSearchParams(base);
  query.set("stage", selected);
  if (before) query.set("before", before);
  if (temporalBefore) query.set("temporalBefore", temporalBefore);
  const { data, error, loading, reload } = useResource<Workflow>(valid ? "snapshot?" + query : null,
    before || temporalBefore ? 0 : 10000);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const groups = (data?.executions || []).map(run => ({ id: run.id, ...stageAttempts(run, selected) }));
  const total = counts.get(selected) || 0;
  const choose = (stage: string) => setParams({ stage });
  const refresh = () => { overview.reload(); reload(); };
  const failed = job?.publication_error || job?.plan_error || job?.last_error;
  const action = job?.publication_status === "failed" ? (job.publication_error?.startsWith("replan: ") ? "重新规划" : "重试发布")
    : job?.stage === "Stopped" || job?.plan_error ? "恢复方案" : job?.last_error ? "重新规划" : null;

  async function resume() {
    setBusy(true);
    setNotice("");
    try {
      await api("run", { body: { issue: Number(issue) } });
      setNotice("已提交恢复请求，等待 Worker 领取。");
      refresh();
    } catch (failure) {
      setNotice(failure instanceof ApiError && failure.code === "not_runnable"
        ? "任务状态已变化，请刷新后再试。" : "恢复请求未提交，请检查登录后重试。");
    } finally { setBusy(false); }
  }

  return <Page title={job ? `#${job.number} ${job.title}` : `Issue #${issue}`} description="任务编排与阶段执行记录"
    action={<Link to="/tasks" className="button"><ArrowLeft size={15} />任务</Link>}>
    {!valid && <Empty>Issue 编号无效。</Empty>}
    <ReadState error={overview.error} loading={overview.loading && !overview.data} />
    {job && <Panel title="工作流状态" action={<Refresh busy={overview.loading} action={refresh} />}>
      <div className="summary-line">
        <Badge value={job.stage} />
        {job.manual_status && <Badge value={job.manual_status} />}
        {job.publication_status && <Badge value={job.publication_status} />}
        {job.plan_id && <span>方案 {job.plan_id}</span>}
        <a className="text-link" href={`${repository}/issues/${job.number}`}>GitHub Issue <ArrowUpRight size={14} /></a>
        {job.comment_url?.startsWith(repository + "/issues/") && <a className="text-link" href={job.comment_url}>审批评论</a>}
        {job.pr_url?.startsWith(repository + "/pull/") && <a className="text-link" href={job.pr_url}>草稿 PR</a>}
      </div>
      {notice && <div className="notice" role="status">{notice}</div>}
    </Panel>}
    {overview.data && <Panel title="编排流程">
      <WorkflowGraph counts={counts} selected={selected} choose={choose} current={current} reached={reached}
        failure={Boolean(failed || failureStage || ciFailure || (!job && latestActivity?.status === "failed"))}
        transitions={overview.data.transitions.map(edge => ({
          source: canonicalStage(edge.source), target: canonicalStage(edge.target),
        }))} />
    </Panel>}
    {overview.data && <Panel title={`${workflowLabel(selected)} · ${total} 次执行`}>
      {selected === current && failed && <div className="notice" role="status">{failed}
        {action && job?.manual_allowed ? session?.user
          ? <button className="button small" disabled={busy} onClick={resume}>{action}</button>
          : <span>登录后可{action}。</span> : null}
      </div>}
      <ReadState error={error} loading={loading && !data} />
      {data?.temporalUnavailable && <p className="notice" role="status">暂时无法读取 Temporal 执行记录。</p>}
      {data && !groups.some(group => group.attempts.length) && !data.temporal.length && <Empty>此阶段暂无执行记录。</Empty>}
      {groups.flatMap(group => [
        ...group.attempts.map(attempt => <details className="detail" key={attempt.id}>
          <summary>执行 #{attempt.execution} · 第 {attempt.attempt} 次 · {time(attempt.started)} · {duration(seconds(attempt.started, attempt.finished))}
            {" "}<Badge value={attempt.state} />
          </summary>
          {attempt.error && <p className="notice">{attempt.error}</p>}
          {attempt.artifacts.length ? <Evidence items={attempt.artifacts} /> : <Empty>本次没有关联的输入输出。</Empty>}
        </details>),
        group.historical.length > 0 && <details className="detail" key={`archive-${group.id}`}>
          <summary>执行 #{group.id} · 无法细分到单次的历史产物</summary><Evidence items={group.historical} />
        </details>,
      ])}
      {data?.temporal.map(activity => {
        const trigger = /\/implementation\/feedback\/(\d+)\/\d+$/.exec(activity.workflow_id)?.[1];
        return <details className="detail" key={`temporal:${activity.id}`}>
          <summary>Temporal · {activity.activity} · 第 {activity.attempt} 次 · {time(activity.started_at)}
            {" · "}{duration(seconds(activity.started_at, activity.finished_at))} <Badge value={activity.status} />
          </summary>
          {trigger && <div className="audit-body"><a className="text-link"
            href={`${repository}/issues/${issue}#issuecomment-${trigger}`}>触发本轮修复的 Issue 评论</a></div>}
          <div className="audit-body"><strong>输入</strong><WorkflowPayload value={activity.inputs} /></div>
          <div className="audit-body"><strong>输出</strong><WorkflowPayload value={activity.output} /></div>
        </details>;
      })}
      {(before || temporalBefore || data?.nextBefore || data?.temporalNextBefore) && <div className="summary-line">
        {(before || temporalBefore) && <button className="button" onClick={() => choose(selected)}>最新尝试</button>}
        {data?.nextBefore && <button className="button" onClick={() => setParams({ stage: selected,
          before: String(data.nextBefore), ...(temporalBefore ? { temporalBefore } : {}) })}>更早的 Worker 尝试</button>}
        {data?.temporalNextBefore && <button className="button" onClick={() => setParams({ stage: selected,
          temporalBefore: String(data.temporalNextBefore), ...(before ? { before } : {}) })}>更早的 Temporal 尝试</button>}
      </div>}
    </Panel>}
  </Page>;
}
