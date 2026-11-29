import type { Timeline } from "./api";
import { canonicalStage } from "../server/workflow-stages";

type Artifact = Timeline["artifacts"][number];
export type PhaseAttempt = {
  id: string; execution: number; attempt: number; started: string; finished: string | null;
  state: string; error?: string | null; artifacts: Artifact[];
};

function stateFrom(artifacts: Artifact[], fallback: string) {
  const output = artifacts.filter(item => item.direction === "output").at(-1);
  const outcome = (output?.payload as { result?: unknown } | null)?.result;
  return outcome === "error" || outcome === "failed" ? "failed" : outcome === "passed" ? "completed" : fallback;
}

export function stageAttempts(run: Timeline, stage: string) {
  const attempts: PhaseAttempt[] = [];
  const historical: Artifact[] = [];
  const names = new Set([
    ...run.stages.map(event => event.stage), ...run.artifacts.map(artifact => artifact.stage),
  ].filter(name => canonicalStage(name) === stage));
  for (const name of names) {
    const events = run.stages.filter(event => event.stage === name);
    const artifacts = run.artifacts.filter(item => item.stage === name);
    if (!events.length) {
      if (artifacts.length) attempts.push({
        id: `archive:${run.id}:${name}`, execution: run.id, attempt: 1, started: artifacts[0].recorded_at,
        finished: artifacts.some(item => item.direction === "output") ? artifacts.at(-1)!.recorded_at : null,
        state: stateFrom(artifacts, run.status), error: run.error, artifacts,
      });
      continue;
    }
    const byId = new Map<number, Artifact[]>();
    for (const item of artifacts) {
      const direct = events.find(event => event.id === item.stage_event_id);
      if (direct) {
        byId.set(direct.id, [...byId.get(direct.id) || [], item]);
        continue;
      }
      // Historical data has only second-resolution timestamps; do not guess when starts tie.
      const prior = events.filter(event => event.recorded_at <= item.recorded_at);
      const recent = prior.at(-1);
      const inferred = events.length === 1 ? events[0] : recent && recent.recorded_at < item.recorded_at &&
        prior.filter(event => event.recorded_at === recent.recorded_at).length === 1 ? recent : null;
      if (inferred) byId.set(inferred.id, [...byId.get(inferred.id) || [], item]);
      else historical.push(item);
    }
    for (const [attempt, event] of events.entries()) {
      const index = run.stages.findIndex(item => item.id === event.id);
      const next = run.stages[index + 1];
      const items = byId.get(event.id) || [];
      attempts.push({
        id: `stage:${event.id}`, execution: run.id, attempt: attempt + 1, started: event.recorded_at,
        finished: next?.recorded_at ?? run.finished_at,
        state: stateFrom(items, next ? "completed" : run.status),
        error: next ? null : run.error, artifacts: items,
      });
    }
  }
  return { attempts: attempts.reverse(), historical };
}
