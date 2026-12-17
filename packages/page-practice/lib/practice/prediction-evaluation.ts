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

export type PredictionMetrics = {
  readonly count: number;
  readonly logLoss: number | null;
  readonly brierScore: number | null;
  readonly precision: number | null;
  readonly recall: number | null;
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
  return {
    trainingSessions: training.length,
    testSessions: testing.length,
    baseline: evaluate(outcomes, (word) =>
      predictWordError(word, model.baseline),
    ),
    contextual: evaluate(outcomes, (word) =>
      predictContextualWordError(word, model),
    ),
  };
}

function evaluate(
  outcomes: readonly CharacterOutcome[],
  predict: (word: string) => WordPrediction,
): ModelEvaluation {
  const characters: BinaryPrediction[] = [];
  const words: BinaryPrediction[] = [];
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
    )
      continue;
    words.push({
      probability: predictOnce(word).errorProbability,
      error: group.some(({ errorType }) => errorType != null),
    });
  }
  return {
    character: metrics(characters),
    word: metrics(words),
    errorClassification: { correct: correctlyClassified, total: classified },
  };
}

function metrics(samples: readonly BinaryPrediction[]): PredictionMetrics {
  let logLoss = 0;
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
    const bounded = Math.max(1e-15, Math.min(1 - 1e-15, probability));
    logLoss -= error ? Math.log(bounded) : Math.log(1 - bounded);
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
    logLoss: samples.length ? logLoss / samples.length : null,
    brierScore: samples.length ? brierScore / samples.length : null,
    precision: predictedPositive ? truePositive / predictedPositive : null,
    recall: actualPositive ? truePositive / actualPositive : null,
    calibration: bins.map(({ count, probability, errors }) => ({
      count,
      meanPrediction: count ? probability / count : null,
      observedRate: count ? errors / count : null,
    })),
  };
}
