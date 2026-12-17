import { deepStrictEqual, ok, strictEqual, throws } from "node:assert";
import { test } from "node:test";
import { Feedback, TextInput, textInputSettings } from "@keybr/textinput";
import {
  classifyContextualObservations,
  collectContextualObservation,
  type ContextualObservation,
} from "./contextual-data.ts";
import {
  createContextualErrorModel,
  predictContextualWordError,
} from "./contextual-prediction.ts";
import { predictWordError } from "./error-prediction.ts";
import { evaluateTemporalPredictions } from "./prediction-evaluation.ts";

function session(
  id: number,
  word: string,
  errorPosition: number | null,
  source: ContextualObservation["source"] = "guided",
): ContextualObservation[] {
  return [...word].flatMap((intended, position) => {
    const base: ContextualObservation = {
      version: 1,
      sessionId: String(id),
      source,
      timeStamp: id * 100 + position,
      inputTimeStamp: position,
      layoutId: "test",
      languageId: "test",
      inputType: "appendChar",
      feedback: Feedback.Succeeded,
      textPosition: position,
      nextTextPosition: position + 1,
      word,
      position,
      intended,
      actual: intended,
      errorType: "correct",
      previous: [...word][position - 1] ?? null,
      following: [...word][position + 1] ?? null,
      timeToType: 50,
      acceptedSteps: [
        {
          position,
          codePoint: intended.codePointAt(0)!,
          timeStamp: position,
          timeToType: 50,
          typo: false,
        },
      ],
    };
    if (position !== errorPosition) return [base];
    return [
      {
        ...base,
        actual: "x",
        errorType: "substitution" as const,
        feedback: Feedback.Failed,
        nextTextPosition: position,
        acceptedSteps: [],
      },
      base,
    ];
  });
}

test("learns an interpretable transition and generalizes to unseen words", () => {
  const data = Array.from({ length: 60 }, (_, i) =>
    session(i + 1, i % 2 ? "ca" : "ba", i % 2 ? null : 1),
  ).flat();
  const model = createContextualErrorModel(data, { features: ["previous"] });
  const hard = predictContextualWordError("bad", model).characters[1];
  const easy = predictContextualWordError("cad", model).characters[1];
  ok(hard.errorProbability > easy.errorProbability);
  ok(hard.errorProbability < 1 && easy.errorProbability > 0);
  strictEqual(hard.mostLikelyIncorrectCharacter, "x");
  strictEqual(
    predictContextualWordError("bad", model).contextualObservations[1],
    30,
  );
  strictEqual(
    predictContextualWordError("za", model).characters[1].errorProbability,
    predictWordError("za", model.baseline).characters[1].errorProbability,
  );
});

test("respects feature selection and excludes training observations by default", () => {
  const data = [
    ...session(1, "ba", 1),
    ...session(2, "ca", null, "error-training"),
  ];
  const model = createContextualErrorModel(data, { features: [] });
  deepStrictEqual(
    predictContextualWordError("ba", model).characters,
    predictWordError("ba", model.baseline).characters,
  );
  strictEqual(model.baseline.observations, 2);
  strictEqual(
    createContextualErrorModel(data, { sources: ["guided", "error-training"] })
      .baseline.observations,
    4,
  );
  throws(
    () => createContextualErrorModel(data, { featureStrength: 0 }),
    RangeError,
  );
  throws(
    () => createContextualErrorModel(data, { features: ["repeat", "repeat"] }),
    RangeError,
  );
});

test("can isolate a particular language and layout", () => {
  const data = [
    ...session(1, "ba", 1),
    ...session(2, "ca", null).map((item) => ({
      ...item,
      layoutId: "other",
    })),
    ...session(3, "da", null).map((item) => ({
      ...item,
      languageId: "other",
    })),
    ...session(4, "ba", 1),
  ];
  const options = { layoutId: "test", languageId: "test" };
  strictEqual(
    createContextualErrorModel(data, options).baseline.observations,
    4,
  );
  const result = evaluateTemporalPredictions(data, options);
  strictEqual(result.trainingSessions, 1);
  strictEqual(result.testSessions, 1);
  strictEqual(result.baseline.character.count, 2);
});

test("learns contextual outcomes from word skips", () => {
  const input = new TextInput("cat dog", {
    ...textInputSettings,
    spaceSkipsWords: true,
  });
  const observations = ["c", " "].map((character, index) => {
    const event = {
      type: "input" as const,
      inputType: "appendChar" as const,
      codePoint: character.codePointAt(0)!,
      timeStamp: index + 1,
      timeToType: 50,
    };
    const beforePosition = input.pos;
    const feedback = input.onInput(event);
    return collectContextualObservation({
      input,
      event,
      beforePosition,
      feedback,
      sessionId: "skip",
      layoutId: "test",
      languageId: "test",
      timeStamp: index + 1,
    });
  });
  const model = createContextualErrorModel(
    classifyContextualObservations(observations, { stopOnError: true }),
    { features: ["previous"] },
  );
  const prediction = predictContextualWordError("cat", model);
  deepStrictEqual(prediction.contextualObservations, [1, 1, 1]);
  strictEqual(prediction.characters[1].mostLikelyErrorType, "omission");
  strictEqual(prediction.characters[2].mostLikelyErrorType, "omission");
});

test("compares context and baseline on later whole sessions without leakage", () => {
  const data = Array.from({ length: 100 }, (_, i) =>
    session(i + 1, i % 2 ? "ca" : "ba", i % 2 ? null : 1),
  ).flat();
  const evaluation = evaluateTemporalPredictions(data);
  strictEqual(evaluation.trainingSessions, 80);
  strictEqual(evaluation.testSessions, 20);
  strictEqual(evaluation.contextual.character.count, 40);
  strictEqual(evaluation.contextual.word.count, 20);
  strictEqual(evaluation.contextual.errorClassification.total, 10);
  ok(
    evaluation.contextual.character.logLoss! <
      evaluation.baseline.character.logLoss!,
  );
  ok(
    evaluation.contextual.word.brierScore! <
      evaluation.baseline.word.brierScore!,
  );
  strictEqual(
    evaluation.contextual.character.calibration.reduce(
      (n, bin) => n + bin.count,
      0,
    ),
    40,
  );
});

test("rejects insufficient and overlapping temporal splits", () => {
  throws(() => evaluateTemporalPredictions(session(1, "ab", null)), RangeError);
  const first = session(1, "ab", null).map((item) => ({
    ...item,
    timeStamp: 200,
  }));
  const second = session(2, "ab", null);
  throws(() => evaluateTemporalPredictions([...first, ...second]), RangeError);
});

test("excludes incomplete words from word metrics but retains character samples", () => {
  const result = evaluateTemporalPredictions([
    ...session(1, "ab", null),
    ...session(2, "cd", null).slice(0, 1),
  ]);
  strictEqual(result.baseline.character.count, 1);
  strictEqual(result.baseline.word.count, 0);
  strictEqual(result.baseline.word.logLoss, null);
});
