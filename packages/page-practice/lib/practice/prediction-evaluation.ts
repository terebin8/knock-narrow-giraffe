import { type ContextualObservation } from "./contextual-data.ts";
import {
  createContextualErrorModel,
  predictContextualWordError,
} from "./contextual-prediction.ts";
import {
  type CharacterOutcome,
  predictWordError,
  resolveCharacterOutcomes,
  type WordPrediction,
} from "./error-prediction.ts";

type BinaryPrediction = { probability: number; error: boolean };
type WordSample = BinaryPrediction & {
  readonly errors: number;
};

export type WordRiskGroup = {
  readonly count: number;
  readonly baselineMeanProbability: number | null;
  readonly contextualMeanProbability: number | null;
  readonly logLossDifference: number | null;
};

export type WordRiskComparison = {
  readonly all: WordRiskGroup;
  readonly withErrors: WordRiskGroup;
  readonly withoutErrors: WordRiskGroup;
  readonly multipleErrorWords: number;
  readonly excludedIncompleteWords: number;
};

export type PredictionMetrics = {
  readonly count: number;
  readonly logLoss: number | null;
  readonly brierScore: number | null;
  readonly precision: number | null;
  readonly recall: number | null;
  readonly averagePrecision: number | null;
  readonly calibration: readonly {
    readonly count: number;
    readonly meanPrediction: number | null;
    readonly observedRate: number | null;
  }[];
};

export type ModelEvaluation = {
  readonly character: PredictionMetrics;
  readonly word: PredictionMetrics;
  readonly errorClassification: {
    readonly correct: number;
    readonly total: number;
  };
};

export function evaluateTemporalPredictions(
  observations: readonly ContextualObservation[],
  {
    trainingFraction = 0.8,
    sources = ["guided"],
    languageId,
    layoutId,
  }: {
    readonly trainingFraction?: number;
    readonly sources?: readonly ContextualObservation["source"][];
    readonly languageId?: string;
    readonly layoutId?: string;
  } = {},
): {
  readonly trainingSessions: number;
  readonly testSessions: number;
  readonly baseline: ModelEvaluation;
  readonly contextual: ModelEvaluation;
  readonly wordComparison: WordRiskComparison;
} {
  if (
    !Number.isFinite(trainingFraction) ||
    trainingFraction <= 0 ||
    trainingFraction >= 1
  ) {
    throw new RangeError("Training fraction must be between zero and one");
  }
  const sessions = new Map<
    string,
    { start: number; end: number; data: ContextualObservation[] }
  >();
  for (const observation of observations) {
    if (
      !sources.includes(observation.source) ||
      (languageId != null && observation.languageId !== languageId) ||
      (layoutId != null && observation.layoutId !== layoutId)
    )
      continue;
    if (!Number.isFinite(observation.timeStamp)) {
      throw new RangeError("Observation timestamp must be finite");
    }
    let session = sessions.get(observation.sessionId);
    if (session == null) {
      sessions.set(
        observation.sessionId,
        (session = {
          start: observation.timeStamp,
          end: observation.timeStamp,
          data: [],
        }),
      );
    }
    session.start = Math.min(session.start, observation.timeStamp);
    session.end = Math.max(session.end, observation.timeStamp);
    session.data.push(observation);
  }
  const ordered = [...sessions.values()].sort((a, b) => a.start - b.start);
  if (ordered.length < 2) {
    throw new RangeError("Temporal evaluation requires at least two sessions");
  }
  const split = Math.max(
    1,
    Math.min(ordered.length - 1, Math.floor(ordered.length * trainingFraction)),
  );
  const training = ordered.slice(0, split);
  const testing = ordered.slice(split);
  if (
    training.reduce((latest, { end }) => Math.max(latest, end), -Infinity) >=
    testing[0].start
  ) {
    throw new RangeError("Training and test sessions must not overlap in time");
  }
  const model = createContextualErrorModel(
    training.flatMap(({ data }) => data),
    { sources },
  );
  const outcomes = resolveCharacterOutcomes(
    testing.flatMap(({ data }) => data),
  );
  const baseline = evaluate(outcomes, (word) =>
    predictWordError(word, model.baseline),
  );
  const contextual = evaluate(outcomes, (word) =>
    predictContextualWordError(word, model),
  );
  return {
    trainingSessions: training.length,
    testSessions: testing.length,
    baseline: baseline.metrics,
    contextual: contextual.metrics,
    wordComparison: compareWordRisk(
      baseline.words,
      contextual.words,
      baseline.excludedIncompleteWords,
    ),
  };
}

function evaluate(
  outcomes: readonly CharacterOutcome[],
  predict: (word: string) => WordPrediction,
): {
  metrics: ModelEvaluation;
  words: WordSample[];
  excludedIncompleteWords: number;
} {
  const characters: BinaryPrediction[] = [];
  const words: WordSample[] = [];
  const wordGroups = new Map<string, CharacterOutcome[]>();
  const predictions = new Map<string, WordPrediction>();
  const predictOnce = (word: string): WordPrediction => {
    let prediction = predictions.get(word);
    if (prediction == null) {
      predictions.set(word, (prediction = predict(word)));
    }
    return prediction;
  };
  let classified = 0;
  let correctlyClassified = 0;
  let excludedIncompleteWords = 0;
  for (const outcome of outcomes) {
    if (outcome.word == null || outcome.position == null) continue;
    const prediction = predictOnce(outcome.word).characters[outcome.position];
    if (prediction == null) continue;
    const error = outcome.errorType != null;
    characters.push({ probability: prediction.errorProbability, error });
    if (error) {
      classified++;
      correctlyClassified += Number(
        prediction.mostLikelyErrorType === outcome.errorType,
      );
    }
    const key = JSON.stringify([
      outcome.sessionId,
      outcome.textPosition - outcome.position,
      outcome.word,
    ]);
    const group = wordGroups.get(key) ?? [];
    group.push(outcome);
    wordGroups.set(key, group);
  }
  for (const group of wordGroups.values()) {
    const word = group[0].word!;
    const length = [...word].length;
    if (
      group.length !== length ||
      new Set(group.map(({ position }) => position)).size !== length
    ) {
      excludedIncompleteWords++;
      continue;
    }
    const errors = group.filter(({ errorType }) => errorType != null).length;
    words.push({
      probability: predictOnce(word).errorProbability,
      error: errors > 0,
      errors,
    });
  }
  return {
    metrics: {
      character: metrics(characters),
      word: metrics(words),
      errorClassification: { correct: correctlyClassified, total: classified },
    },
    words,
    excludedIncompleteWords,
  };
}

function compareWordRisk(
  baseline: readonly WordSample[],
  contextual: readonly WordSample[],
  excludedIncompleteWords: number,
): WordRiskComparison {
  if (
    baseline.length !== contextual.length ||
    baseline.some((sample, i) => sample.errors !== contextual[i].errors)
  ) {
    throw new Error("Word evaluation samples do not match");
  }
  const summarize = (hasError: boolean | null): WordRiskGroup => {
    let count = 0;
    let baselineSum = 0;
    let contextualSum = 0;
    let difference = 0;
    for (let i = 0; i < baseline.length; i++) {
      const sample = baseline[i];
      if (hasError != null && sample.error !== hasError) continue;
      count++;
      baselineSum += sample.probability;
      contextualSum += contextual[i].probability;
      difference += logLoss(contextual[i]) - logLoss(sample);
    }
    return {
      count,
      baselineMeanProbability: count ? baselineSum / count : null,
      contextualMeanProbability: count ? contextualSum / count : null,
      logLossDifference: count ? difference / count : null,
    };
  };
  return {
    all: summarize(null),
    withErrors: summarize(true),
    withoutErrors: summarize(false),
    multipleErrorWords: baseline.filter(({ errors }) => errors > 1).length,
    excludedIncompleteWords,
  };
}

function logLoss({ probability, error }: BinaryPrediction): number {
  const bounded = Math.max(1e-15, Math.min(1 - 1e-15, probability));
  return error ? -Math.log(bounded) : -Math.log(1 - bounded);
}

function metrics(samples: readonly BinaryPrediction[]): PredictionMetrics {
  let totalLogLoss = 0;
  let brierScore = 0;
  let truePositive = 0;
  let predictedPositive = 0;
  let actualPositive = 0;
  const bins = Array.from({ length: 10 }, () => ({
    count: 0,
    probability: 0,
    errors: 0,
  }));
  for (const { probability, error } of samples) {
    totalLogLoss += logLoss({ probability, error });
    brierScore += (probability - Number(error)) ** 2;
    predictedPositive += Number(probability >= 0.5);
    actualPositive += Number(error);
    truePositive += Number(error && probability >= 0.5);
    const bin = bins[Math.min(9, Math.floor(probability * 10))];
    bin.count++;
    bin.probability += probability;
    bin.errors += Number(error);
  }
  return {
    count: samples.length,
    logLoss: samples.length ? totalLogLoss / samples.length : null,
    brierScore: samples.length ? brierScore / samples.length : null,
    precision: predictedPositive ? truePositive / predictedPositive : null,
    recall: actualPositive ? truePositive / actualPositive : null,
    averagePrecision: averagePrecision(samples, actualPositive),
    calibration: bins.map(({ count, probability, errors }) => ({
      count,
      meanPrediction: count ? probability / count : null,
      observedRate: count ? errors / count : null,
    })),
  };
}

function averagePrecision(
  samples: readonly BinaryPrediction[],
  positives: number,
): number | null {
  if (!positives) return null;
  const sorted = [...samples].sort((a, b) => b.probability - a.probability);
  let truePositive = 0;
  let score = 0;
  for (let i = 0; i < sorted.length;) {
    let end = i;
    let groupPositive = 0;
    while (
      end < sorted.length &&
      sorted[end].probability === sorted[i].probability
    ) {
      groupPositive += Number(sorted[end].error);
      end++;
    }
    truePositive += groupPositive;
    score += (groupPositive / positives) * (truePositive / end);
    i = end;
  }
  return score;
}
