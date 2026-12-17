import { type ContextualObservation } from "./contextual-data.ts";
import { resolveCharacterOutcomes } from "./error-prediction.ts";

export type ErrorPatternDefinition =
  | {
      readonly kind: "word-position";
      readonly intended: string;
      readonly position: "beginning" | "middle" | "end";
    }
  | {
      readonly kind: "previous-character";
      readonly intended: string;
      readonly previous: string;
    }
  | {
      readonly kind: "following-character";
      readonly intended: string;
      readonly following: string;
    };

export type DiscoveredErrorPattern = {
  readonly id: string;
  readonly description: string;
  readonly definition: ErrorPatternDefinition;
  readonly observations: number;
  readonly errors: number;
  readonly errorRate: number;
  readonly sessions: number;
  readonly baselineObservations: number;
  readonly baselineErrors: number;
  readonly baselineSessions: number;
  readonly baselineErrorRate: number | null;
  readonly effectSize: number | null;
  readonly reliability: "insufficient" | "exploratory";
  readonly score: number;
  readonly examples: readonly string[];
  readonly lastUpdated: number;
};

type Counts = {
  observations: number;
  errors: number;
};

type Candidate = {
  definition: ErrorPatternDefinition;
  observations: number;
  errors: number;
  sessions: Map<string, number>;
  examples: Set<string>;
  lastUpdated: number;
};

/**
 * Discover candidate associations, not statistically established findings.
 * The comparison group consists of other contexts for the same character.
 */
export function discoverErrorPatterns(
  observations: readonly ContextualObservation[],
  {
    sources = ["guided"],
    languageId,
    layoutId,
  }: {
    readonly sources?: readonly ContextualObservation["source"][];
    readonly languageId?: string;
    readonly layoutId?: string;
  } = {},
): DiscoveredErrorPattern[] {
  const selected = observations.filter(
    (item) =>
      sources.includes(item.source) &&
      (languageId == null || item.languageId === languageId) &&
      (layoutId == null || item.layoutId === layoutId),
  );
  const sessionTimes = new Map<string, number>();
  for (const item of selected) {
    if (!Number.isFinite(item.timeStamp)) {
      throw new RangeError("Observation timestamp must be finite");
    }
    sessionTimes.set(
      item.sessionId,
      Math.max(sessionTimes.get(item.sessionId) ?? -Infinity, item.timeStamp),
    );
  }
  const totals = new Map<string, Counts>();
  const candidates = new Map<string, Candidate>();
  // Session-specific counts allow the complement's distinct sessions to be
  // computed even when a session contains both matching and other contexts.
  const perSession = new Map<string, Map<string, number>>();
  for (const outcome of resolveCharacterOutcomes(selected)) {
    const { word, position, intended, sessionId, errorType } = outcome;
    if (word == null || position == null) continue;
    let total = totals.get(intended);
    if (total == null) {
      totals.set(intended, (total = { observations: 0, errors: 0 }));
    }
    total.observations++;
    total.errors += Number(errorType != null);
    let sessionCounts = perSession.get(intended);
    if (sessionCounts == null) {
      perSession.set(intended, (sessionCounts = new Map()));
    }
    sessionCounts.set(sessionId, (sessionCounts.get(sessionId) ?? 0) + 1);
    for (const definition of definitionsAt(word, position)) {
      const id = patternId(definition);
      let candidate = candidates.get(id);
      if (candidate == null) {
        candidates.set(
          id,
          (candidate = {
            definition,
            observations: 0,
            errors: 0,
            sessions: new Map(),
            examples: new Set(),
            lastUpdated: -Infinity,
          }),
        );
      }
      candidate.observations++;
      candidate.errors += Number(errorType != null);
      candidate.sessions.set(
        sessionId,
        (candidate.sessions.get(sessionId) ?? 0) + 1,
      );
      candidate.examples.add(word);
      if (candidate.examples.size > 5) {
        candidate.examples.delete([...candidate.examples].sort().at(-1)!);
      }
      candidate.lastUpdated = Math.max(
        candidate.lastUpdated,
        sessionTimes.get(sessionId)!,
      );
    }
  }

  const patterns: DiscoveredErrorPattern[] = [];
  for (const [id, candidate] of candidates) {
    if (!candidate.errors) continue;
    const { intended } = candidate.definition;
    const total = totals.get(intended)!;
    const baselineObservations = total.observations - candidate.observations;
    const baselineErrors = total.errors - candidate.errors;
    const characterSessions = perSession.get(intended)!;
    let baselineSessions = characterSessions.size;
    for (const [sessionId, matched] of candidate.sessions) {
      if (characterSessions.get(sessionId) === matched) baselineSessions--;
    }

    const errorRate = candidate.errors / candidate.observations;
    const baselineErrorRate = baselineObservations
      ? baselineErrors / baselineObservations
      : null;
    const effectSize =
      baselineErrorRate == null ? null : errorRate - baselineErrorRate;
    if (effectSize != null && effectSize <= 0) continue;
    const sessions = candidate.sessions.size;
    const reliability =
      candidate.observations >= 20 &&
      baselineObservations >= 20 &&
      candidate.errors >= 3 &&
      sessions >= 3 &&
      baselineSessions >= 3
        ? "exploratory"
        : "insufficient";
    const effectiveSample =
      (candidate.observations * baselineObservations) /
      (candidate.observations + baselineObservations || 1);
    const score =
      Math.max(0, effectSize ?? 0) *
      (effectiveSample / (effectiveSample + 20)) *
      Math.min(1, sessions / 5, baselineSessions / 5);
    patterns.push({
      id,
      description: describe(candidate.definition),
      definition: candidate.definition,
      observations: candidate.observations,
      errors: candidate.errors,
      errorRate,
      sessions,
      baselineObservations,
      baselineErrors,
      baselineSessions,
      baselineErrorRate,
      effectSize,
      reliability,
      score,
      examples: [...candidate.examples].sort().slice(0, 5),
      lastUpdated: candidate.lastUpdated,
    });
  }
  return patterns.sort(
    (a, b) =>
      b.score - a.score ||
      b.observations - a.observations ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export function matchesErrorPattern(
  definition: ErrorPatternDefinition,
  word: string,
  position: number,
): boolean {
  const characters = [...word];
  if (
    !Number.isInteger(position) ||
    position < 0 ||
    position >= characters.length ||
    characters[position] !== definition.intended
  ) {
    return false;
  }
  switch (definition.kind) {
    case "word-position":
      return (
        (definition.position === "beginning" && position === 0) ||
        (definition.position === "end" && position === characters.length - 1) ||
        (definition.position === "middle" &&
          position > 0 &&
          position < characters.length - 1)
      );
    case "previous-character":
      return characters[position - 1] === definition.previous;
    case "following-character":
      return characters[position + 1] === definition.following;
  }
}

function definitionsAt(
  word: string,
  position: number,
): ErrorPatternDefinition[] {
  const characters = [...word];
  const intended = characters[position];
  const definitions: ErrorPatternDefinition[] = [];
  if (position === 0) {
    definitions.push({
      kind: "word-position",
      intended,
      position: "beginning",
    });
  }
  if (position === characters.length - 1) {
    definitions.push({ kind: "word-position", intended, position: "end" });
  }
  if (position > 0 && position < characters.length - 1) {
    definitions.push({ kind: "word-position", intended, position: "middle" });
  }
  if (position > 0) {
    definitions.push({
      kind: "previous-character",
      intended,
      previous: characters[position - 1],
    });
  }
  if (position < characters.length - 1) {
    definitions.push({
      kind: "following-character",
      intended,
      following: characters[position + 1],
    });
  }
  return definitions;
}

function patternId(definition: ErrorPatternDefinition): string {
  switch (definition.kind) {
    case "word-position":
      return JSON.stringify([
        definition.kind,
        definition.intended,
        definition.position,
      ]);
    case "previous-character":
      return JSON.stringify([
        definition.kind,
        definition.intended,
        definition.previous,
      ]);
    case "following-character":
      return JSON.stringify([
        definition.kind,
        definition.intended,
        definition.following,
      ]);
  }
}

function describe(definition: ErrorPatternDefinition): string {
  switch (definition.kind) {
    case "word-position":
      return `"${definition.intended}" at the ${definition.position} of a word`;
    case "previous-character":
      return `"${definition.intended}" after "${definition.previous}"`;
    case "following-character":
      return `"${definition.intended}" before "${definition.following}"`;
  }
}
