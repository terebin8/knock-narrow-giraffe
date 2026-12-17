import { Feedback } from "@keybr/textinput";
import {
  type ContextualErrorType,
  type ContextualObservation,
} from "./contextual-data.ts";

export type CharacterErrorStats = {
  readonly observations: number;
  readonly errors: number;
  readonly errorTypes: ReadonlyMap<ContextualErrorType, number>;
  readonly incorrectCharacters: ReadonlyMap<string, number>;
};

export type CharacterErrorBaseline = {
  readonly globalErrorRate: number;
  readonly priorStrength: number;
  readonly observations: number;
  readonly characters: ReadonlyMap<string, CharacterErrorStats>;
};

export type CharacterPrediction = {
  readonly position: number;
  readonly intended: string;
  readonly errorProbability: number;
  readonly confidence: number;
  readonly observations: number;
  readonly errors: number;
  readonly mostLikelyErrorType: ContextualErrorType | null;
  readonly mostLikelyIncorrectCharacter: string | null;
};

export type WordPrediction = {
  readonly characters: readonly CharacterPrediction[];
  readonly errorProbability: number;
};

const defaultPriorErrorRate = 0.05;
const defaultPriorStrength = 8;

export function createCharacterErrorBaseline(
  observations: readonly ContextualObservation[],
  {
    priorErrorRate = defaultPriorErrorRate,
    priorStrength = defaultPriorStrength,
    sources = ["guided"],
  }: {
    readonly priorErrorRate?: number;
    readonly priorStrength?: number;
    readonly sources?: readonly ContextualObservation["source"][];
  } = {},
): CharacterErrorBaseline {
  if (
    !Number.isFinite(priorErrorRate) ||
    priorErrorRate < 0 ||
    priorErrorRate > 1
  ) {
    throw new RangeError("Prior error rate must be between zero and one");
  }
  if (!Number.isFinite(priorStrength) || priorStrength <= 0) {
    throw new RangeError("Prior strength must be positive");
  }

  const resolved = resolveCharacterOutcomes(
    observations.filter(({ source }) => sources.includes(source)),
  );
  const totalErrors = resolved.reduce(
    (sum, { errorType }) => sum + Number(errorType != null),
    0,
  );
  const globalErrorRate =
    (totalErrors + priorErrorRate * priorStrength) /
    (resolved.length + priorStrength);
  const mutable = new Map<
    string,
    {
      observations: number;
      errors: number;
      errorTypes: Map<ContextualErrorType, number>;
      incorrectCharacters: Map<string, number>;
    }
  >();

  for (const { intended, errorType, actual } of resolved) {
    let stats = mutable.get(intended);
    if (stats == null) {
      mutable.set(
        intended,
        (stats = {
          observations: 0,
          errors: 0,
          errorTypes: new Map(),
          incorrectCharacters: new Map(),
        }),
      );
    }
    stats.observations += 1;
    if (errorType != null) {
      stats.errors += 1;
      increment(stats.errorTypes, errorType);
      if (errorType === "substitution" && actual != null) {
        increment(stats.incorrectCharacters, actual);
      }
    }
  }

  const characters = new Map<string, CharacterErrorStats>();
  for (const [character, stats] of mutable) {
    characters.set(character, {
      observations: stats.observations,
      errors: stats.errors,
      errorTypes: stats.errorTypes,
      incorrectCharacters: stats.incorrectCharacters,
    });
  }
  return {
    globalErrorRate,
    priorStrength,
    observations: resolved.length,
    characters,
  };
}

export function predictWordError(
  word: string,
  baseline: CharacterErrorBaseline,
): WordPrediction {
  const characters = [...word].map((intended, position) => {
    const stats = baseline.characters.get(intended);
    const observations = stats?.observations ?? 0;
    const errors = stats?.errors ?? 0;
    const errorProbability =
      (errors + baseline.globalErrorRate * baseline.priorStrength) /
      (observations + baseline.priorStrength);
    return {
      position,
      intended,
      errorProbability,
      confidence: observations / (observations + baseline.priorStrength),
      observations,
      errors,
      mostLikelyErrorType: mostFrequent(stats?.errorTypes),
      mostLikelyIncorrectCharacter:
        mostFrequent(stats?.incorrectCharacters) ?? null,
    };
  });

  return {
    characters,
    // Position errors are treated as independent because the baseline stores
    // marginal character rates, not joint outcomes across word positions.
    errorProbability:
      1 -
      characters.reduce((probability, item) => {
        return probability * (1 - item.errorProbability);
      }, 1),
  };
}

export type CharacterOutcome = {
  readonly intended: string;
  readonly errorType: ContextualErrorType | null;
  readonly actual: string | null;
  readonly sessionId: string;
  readonly textPosition: number;
  readonly word: string | null;
  readonly position: number | null;
};

export function resolveCharacterOutcomes(
  observations: readonly ContextualObservation[],
): CharacterOutcome[] {
  const groups = new Map<
    string,
    {
      readonly sessionId: string;
      readonly position: number;
      readonly intended: string;
      readonly word: string | null;
      readonly wordPosition: number | null;
      readonly errors: ContextualObservation[];
    }
  >();
  const acceptedSteps = new Map<
    string,
    Map<
      number,
      {
        readonly intended: string;
        readonly typo: boolean;
        readonly observation: ContextualObservation;
      }
    >
  >();

  for (const observation of observations) {
    let sessionSteps = acceptedSteps.get(observation.sessionId);
    if (sessionSteps == null) {
      acceptedSteps.set(observation.sessionId, (sessionSteps = new Map()));
    }

    if (observation.inputType === "clearWord") {
      for (
        let position = observation.nextTextPosition;
        position < observation.textPosition;
        position++
      ) {
        sessionSteps.delete(position);
      }
    }

    if (
      (observation.inputType === "appendChar" ||
        observation.inputType === "appendLineBreak") &&
      observation.position >= 0
    ) {
      const characters = [...observation.word];
      if (
        observation.position < characters.length &&
        characters[observation.position] === observation.intended &&
        !/^\s$/u.test(observation.intended)
      ) {
        const key = outcomeKey(
          observation.sessionId,
          observation.textPosition,
          observation.intended,
        );
        let group = groups.get(key);
        if (group == null) {
          groups.set(
            key,
            (group = {
              sessionId: observation.sessionId,
              position: observation.textPosition,
              intended: observation.intended,
              word: observation.word,
              wordPosition: observation.position,
              errors: [],
            }),
          );
        }
        if (isError(observation)) {
          group.errors.push(observation);
        }
      }
    }

    const wordStart = observation.textPosition - observation.position;
    const wordCharacters = [...observation.word];
    for (const step of observation.acceptedSteps) {
      const position = step.position - wordStart;
      const intended =
        wordCharacters[position] ?? String.fromCodePoint(step.codePoint);
      if (intended != null && !/^\s$/u.test(intended)) {
        sessionSteps.set(step.position, {
          intended,
          typo: step.typo,
          observation,
        });
      }
    }
  }

  for (const [sessionId, steps] of acceptedSteps) {
    for (const [position, step] of steps) {
      const key = outcomeKey(sessionId, position, step.intended);
      if (!groups.has(key)) {
        const wordPosition =
          position -
          (step.observation.textPosition - step.observation.position);
        const wordCharacters = [...step.observation.word];
        const hasContext =
          wordPosition >= 0 && wordCharacters[wordPosition] === step.intended;
        groups.set(key, {
          sessionId,
          position,
          intended: step.intended,
          word: hasContext ? step.observation.word : null,
          wordPosition: hasContext ? wordPosition : null,
          errors: [],
        });
      }
    }
  }

  const outcomes: CharacterOutcome[] = [];
  for (const group of groups.values()) {
    const accepted = acceptedSteps.get(group.sessionId)?.get(group.position);
    if (group.errors.length > 0 || accepted?.typo) {
      const classified = group.errors.filter(
        ({ errorType }) => errorType !== "other" && errorType !== "correct",
      );
      const error =
        mostFrequentObservationType(classified) ??
        (accepted?.typo && isWordSkip(accepted.observation)
          ? {
              errorType: "omission" as const,
              actual: accepted.observation.actual,
            }
          : null);
      const actual = error?.errorType === "substitution" ? error.actual : null;
      outcomes.push({
        intended: group.intended,
        errorType: error?.errorType ?? "other",
        actual,
        sessionId: group.sessionId,
        textPosition: group.position,
        word: group.word,
        position: group.wordPosition,
      });
    } else if (accepted != null) {
      outcomes.push({
        intended: group.intended,
        errorType: null,
        actual: null,
        sessionId: group.sessionId,
        textPosition: group.position,
        word: group.word,
        position: group.wordPosition,
      });
    }
  }
  return outcomes;
}

function outcomeKey(
  sessionId: string,
  position: number,
  intended: string,
): string {
  return JSON.stringify([sessionId, position, intended]);
}

function isWordSkip(observation: ContextualObservation): boolean {
  return (
    observation.actual === " " &&
    observation.feedback === Feedback.Recovered &&
    observation.acceptedSteps.some(({ typo }) => typo)
  );
}

function isError(observation: ContextualObservation): boolean {
  if (
    observation.errorType !== "other" &&
    observation.errorType !== "correct"
  ) {
    return true;
  }
  return (
    observation.inputType === "appendChar" &&
    observation.actual != null &&
    observation.actual !== observation.intended
  );
}

function mostFrequentObservationType(
  observations: readonly ContextualObservation[],
): ContextualObservation | null {
  const counts = new Map<ContextualErrorType, number>();
  for (const observation of observations) {
    increment(counts, observation.errorType);
  }
  const type = mostFrequent(counts);
  if (type == null) {
    return null;
  }
  return (
    observations.find((observation) => observation.errorType === type) ?? null
  );
}

function mostFrequent<T>(counts: ReadonlyMap<T, number> | undefined): T | null {
  let best: T | null = null;
  let bestCount = 0;
  for (const [item, count] of counts ?? []) {
    if (count > bestCount) {
      best = item;
      bestCount = count;
    }
  }
  return best;
}

function increment<T>(counts: Map<T, number>, item: T): void {
  counts.set(item, (counts.get(item) ?? 0) + 1);
}
