import { type ContextualObservation } from "./contextual-data.ts";
import {
  type CharacterErrorBaseline,
  createCharacterErrorBaseline,
  predictWordError,
  resolveCharacterOutcomes,
  type WordPrediction,
} from "./error-prediction.ts";

export type ContextFeature = "previous" | "following" | "position" | "repeat";

const defaultFeatures: readonly ContextFeature[] = [
  "previous",
  "following",
  "position",
  "repeat",
];

type Counts = { observations: number; errors: number };

export type ContextualErrorModel = {
  readonly baseline: CharacterErrorBaseline;
  readonly features: readonly ContextFeature[];
  readonly featureStrength: number;
  readonly counts: ReadonlyMap<string, Readonly<Counts>>;
};

export function createContextualErrorModel(
  observations: readonly ContextualObservation[],
  {
    features = defaultFeatures,
    featureStrength = 20,
    sources = ["guided"],
    languageId,
    layoutId,
  }: {
    readonly features?: readonly ContextFeature[];
    readonly featureStrength?: number;
    readonly sources?: readonly ContextualObservation["source"][];
    readonly languageId?: string;
    readonly layoutId?: string;
  } = {},
): ContextualErrorModel {
  if (!Number.isFinite(featureStrength) || featureStrength <= 0) {
    throw new RangeError("Feature strength must be positive");
  }
  if (new Set(features).size !== features.length) {
    throw new RangeError("Context features must be unique");
  }
  const selected = observations.filter(
    (observation) =>
      sources.includes(observation.source) &&
      (languageId == null || observation.languageId === languageId) &&
      (layoutId == null || observation.layoutId === layoutId),
  );
  const baseline = createCharacterErrorBaseline(selected, { sources });
  const counts = new Map<string, Counts>();
  for (const outcome of resolveCharacterOutcomes(selected)) {
    if (outcome.word == null || outcome.position == null) {
      continue;
    }
    for (const key of featureKeys(outcome.word, outcome.position, features)) {
      let count = counts.get(key);
      if (count == null) {
        counts.set(key, (count = { observations: 0, errors: 0 }));
      }
      count.observations++;
      count.errors += Number(outcome.errorType != null);
    }
  }
  return { baseline, features: [...features], featureStrength, counts };
}

export function predictContextualWordError(
  word: string,
  model: ContextualErrorModel,
): WordPrediction & { readonly contextualObservations: readonly number[] } {
  const baseline = predictWordError(word, model.baseline);
  const contextualObservations: number[] = [];
  const characters = baseline.characters.map((character) => {
    const matching = featureKeys(word, character.position, model.features)
      .map((key) => model.counts.get(key))
      .filter((count): count is Readonly<Counts> => count != null);
    contextualObservations.push(
      matching.reduce((max, count) => Math.max(max, count.observations), 0),
    );
    if (matching.length === 0) {
      return character;
    }
    // Average separately smoothed estimates rather than counting correlated
    // features as independent observations.
    const errorProbability =
      matching.reduce(
        (sum, count) =>
          sum +
          (count.errors + model.featureStrength * character.errorProbability) /
            (count.observations + model.featureStrength),
        0,
      ) / matching.length;
    return { ...character, errorProbability };
  });
  return {
    characters,
    contextualObservations,
    errorProbability:
      1 - characters.reduce((p, item) => p * (1 - item.errorProbability), 1),
  };
}

function featureKeys(
  word: string,
  position: number,
  features: readonly ContextFeature[],
): string[] {
  const characters = [...word];
  const intended = characters[position];
  return features.map((feature) => {
    let value: string;
    switch (feature) {
      case "previous":
        value = characters[position - 1] ?? "";
        break;
      case "following":
        value = characters[position + 1] ?? "";
        break;
      case "position":
        value =
          position === 0
            ? "beginning"
            : position === characters.length - 1
              ? "end"
              : "middle";
        break;
      case "repeat":
        value = String(
          characters[position - 1] === intended ||
            characters[position + 1] === intended,
        );
        break;
    }
    return JSON.stringify([feature, intended, value]);
  });
}
