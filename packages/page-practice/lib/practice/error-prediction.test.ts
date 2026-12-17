import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import { Feedback, TextInput, textInputSettings } from "@keybr/textinput";
import {
  classifyContextualObservations,
  collectContextualObservation,
  type ContextualErrorType,
  type ContextualObservation,
} from "./contextual-data.ts";
import {
  createCharacterErrorBaseline,
  predictWordError,
} from "./error-prediction.ts";

function observation({
  sessionId = "session",
  textPosition,
  word,
  position,
  intended,
  actual,
  errorType,
  source = "guided",
}: {
  readonly sessionId?: string;
  readonly textPosition: number;
  readonly word: string;
  readonly position: number;
  readonly intended: string;
  readonly actual: string | null;
  readonly errorType: ContextualErrorType;
  readonly source?: ContextualObservation["source"];
}): ContextualObservation {
  return {
    version: 1,
    sessionId,
    source,
    timeStamp: 1,
    inputTimeStamp: 1,
    layoutId: "test",
    languageId: "en",
    inputType: "appendChar",
    feedback: errorType === "correct" ? Feedback.Succeeded : Feedback.Failed,
    textPosition,
    nextTextPosition: errorType === "correct" ? textPosition + 1 : textPosition,
    word,
    position,
    intended,
    actual,
    errorType,
    previous: position > 0 ? [...word][position - 1] : null,
    following: [...word][position + 1] ?? null,
    timeToType: 50,
    acceptedSteps:
      errorType === "correct"
        ? [
            {
              position: textPosition,
              codePoint: intended.codePointAt(0)!,
              timeStamp: 1,
              timeToType: 50,
              typo: false,
            },
          ]
        : [],
  };
}

test("builds smoothed per-character rates from resolved character outcomes", () => {
  const data = [
    observation({
      sessionId: "s1",
      textPosition: 0,
      word: "ab",
      position: 0,
      intended: "a",
      actual: "x",
      errorType: "substitution",
    }),
    observation({
      sessionId: "s1",
      textPosition: 0,
      word: "ab",
      position: 0,
      intended: "a",
      actual: "a",
      errorType: "correct",
    }),
    observation({
      sessionId: "s1",
      textPosition: 1,
      word: "ab",
      position: 1,
      intended: "b",
      actual: "b",
      errorType: "correct",
    }),
    observation({
      sessionId: "s2",
      textPosition: 0,
      word: "ab",
      position: 0,
      intended: "a",
      actual: "a",
      errorType: "correct",
    }),
  ];
  const baseline = createCharacterErrorBaseline(data);
  const prediction = predictWordError("ab", baseline);

  strictEqual(baseline.observations, 3);
  strictEqual(baseline.characters.get("a")?.observations, 2);
  strictEqual(baseline.characters.get("a")?.errors, 1);
  strictEqual(baseline.characters.get("b")?.errors, 0);
  strictEqual(prediction.characters[0].mostLikelyErrorType, "substitution");
  strictEqual(prediction.characters[0].mostLikelyIncorrectCharacter, "x");
  strictEqual(prediction.characters[0].confidence, 0.2);
  strictEqual(
    prediction.characters[0].errorProbability >
      prediction.characters[1].errorProbability,
    true,
  );
  strictEqual(
    prediction.errorProbability,
    1 -
      (1 - prediction.characters[0].errorProbability) *
        (1 - prediction.characters[1].errorProbability),
  );
});

test("predicts unseen characters using the global prior with zero reliability", () => {
  const baseline = createCharacterErrorBaseline([
    observation({
      textPosition: 0,
      word: "a",
      position: 0,
      intended: "a",
      actual: "x",
      errorType: "other",
    }),
  ]);
  const prediction = predictWordError("🧑‍💻", baseline);

  strictEqual(prediction.characters.length, 3);
  strictEqual(prediction.characters[0].observations, 0);
  strictEqual(prediction.characters[0].confidence, 0);
  strictEqual(
    prediction.characters[0].errorProbability,
    baseline.globalErrorRate,
  );
  strictEqual(prediction.characters[0].mostLikelyErrorType, null);
});

test("resolves recovered character sequences into position-level outcomes", () => {
  const input = new TextInput("abcd", textInputSettings);
  const observations = [..."xbcd"].map((character, index) => {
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
      sessionId: "recovery",
      layoutId: "test",
      languageId: "en",
      timeStamp: index + 1,
    });
  });
  const baseline = createCharacterErrorBaseline(
    classifyContextualObservations(observations, { stopOnError: true }),
  );

  strictEqual(baseline.observations, 4);
  strictEqual(baseline.characters.get("a")?.errors, 1);
  strictEqual(baseline.characters.get("b")?.errors, 0);
  strictEqual(baseline.characters.get("c")?.errors, 0);
  strictEqual(baseline.characters.get("d")?.errors, 0);
});

test("counts all positions skipped by a word skip", () => {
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
      languageId: "en",
      timeStamp: index + 1,
    });
  });
  const classified = classifyContextualObservations(observations, {
    stopOnError: true,
  });
  const baseline = createCharacterErrorBaseline(classified);

  strictEqual(baseline.characters.get("a")?.errors, 1);
  strictEqual(baseline.characters.get("t")?.errors, 1);
  strictEqual(baseline.characters.get("c")?.errors, 0);
  strictEqual(baseline.characters.get("a")?.errorTypes.get("omission"), 1);
  strictEqual(baseline.characters.get("t")?.errorTypes.get("omission"), 1);
});

test("includes recovered characters across a word boundary", () => {
  const input = new TextInput("a bcd", {
    ...textInputSettings,
    spaceSkipsWords: false,
  });
  const observations = ["x", " ", "b", "c"].map((character, index) => {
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
      sessionId: "cross-word",
      layoutId: "test",
      languageId: "en",
      timeStamp: index + 1,
    });
  });
  const baseline = createCharacterErrorBaseline(
    classifyContextualObservations(observations, { stopOnError: true }),
  );

  strictEqual(input.pos, 4);
  strictEqual(baseline.characters.get("a")?.errors, 1);
  strictEqual(baseline.characters.get("b")?.errors, 0);
  strictEqual(baseline.characters.get("c")?.errors, 0);
});

test("uses a personalized prior and keeps sparse estimates away from extremes", () => {
  const data = Array.from({ length: 20 }, (_, index) =>
    observation({
      sessionId: `s${index}`,
      textPosition: 0,
      word: "a",
      position: 0,
      intended: "a",
      actual: index < 18 ? "x" : "a",
      errorType: index < 18 ? "other" : "correct",
    }),
  );
  data.push(
    observation({
      sessionId: "one",
      textPosition: 0,
      word: "b",
      position: 0,
      intended: "b",
      actual: "b",
      errorType: "correct",
    }),
  );
  const baseline = createCharacterErrorBaseline(data);
  const prediction = predictWordError("b", baseline).characters[0];

  strictEqual(baseline.globalErrorRate > 0.5, true);
  strictEqual(prediction.errorProbability < baseline.globalErrorRate, true);
  strictEqual(prediction.errorProbability > 0, true);
  strictEqual(prediction.errorProbability < 1, true);
});

test("keeps error-training samples out of the default baseline", () => {
  const data = [
    observation({
      textPosition: 0,
      word: "a",
      position: 0,
      intended: "a",
      actual: "a",
      errorType: "correct",
    }),
    observation({
      sessionId: "training",
      textPosition: 0,
      word: "a",
      position: 0,
      intended: "a",
      actual: "x",
      errorType: "other",
      source: "error-training",
    }),
  ];

  strictEqual(createCharacterErrorBaseline(data).observations, 1);
  strictEqual(
    createCharacterErrorBaseline(data, {
      sources: ["guided", "error-training"],
    }).observations,
    2,
  );
});

test("rejects invalid smoothing options", () => {
  const empty: ContextualObservation[] = [];
  deepStrictEqual(createCharacterErrorBaseline(empty).observations, 0);
  for (const priorErrorRate of [-0.1, 1.1, NaN]) {
    let didThrow = false;
    try {
      createCharacterErrorBaseline(empty, { priorErrorRate });
    } catch (error) {
      didThrow = error instanceof RangeError;
    }
    strictEqual(didThrow, true);
  }
});
