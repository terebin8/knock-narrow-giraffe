import { deepStrictEqual, ok, strictEqual, throws } from "node:assert";
import { test } from "node:test";
import { Feedback, TextInput, textInputSettings } from "@keybr/textinput";
import {
  classifyContextualObservations,
  collectContextualObservation,
  type ContextualObservation,
} from "./contextual-data.ts";
import {
  discoverErrorPatterns,
  matchesErrorPattern,
} from "./error-patterns.ts";

function sample({
  sessionId,
  word,
  position,
  error = false,
  textPosition = position,
  timeStamp = 1,
  source = "guided",
  languageId = "test",
  layoutId = "test",
}: {
  sessionId: string;
  word: string;
  position: number;
  error?: boolean;
  textPosition?: number;
  timeStamp?: number;
  source?: ContextualObservation["source"];
  languageId?: string;
  layoutId?: string;
}): ContextualObservation[] {
  const intended = [...word][position];
  const correct: ContextualObservation = {
    version: 1,
    sessionId,
    source,
    timeStamp,
    inputTimeStamp: timeStamp,
    layoutId,
    languageId,
    inputType: "appendChar",
    feedback: Feedback.Succeeded,
    textPosition,
    nextTextPosition: textPosition + 1,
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
        position: textPosition,
        codePoint: intended.codePointAt(0)!,
        timeStamp,
        timeToType: 50,
        typo: false,
      },
    ],
  };
  return error
    ? [
        {
          ...correct,
          feedback: Feedback.Failed,
          actual: "x",
          nextTextPosition: textPosition,
          errorType: "substitution",
          acceptedSteps: [],
        },
        correct,
      ]
    : [correct];
}

test("discovers elevated word-initial errors against other uses of the same character", () => {
  const observations = Array.from({ length: 60 }, (_, i) =>
    sample({
      sessionId: `s${i}`,
      word: i < 30 ? "la" : "al",
      position: i < 30 ? 0 : 1,
      error: i < 12,
      timeStamp: i + 1,
    }),
  ).flat();
  const patterns = discoverErrorPatterns(observations);
  const initial = patterns.find(
    (item) =>
      item.definition.kind === "word-position" &&
      item.definition.intended === "l" &&
      item.definition.position === "beginning",
  )!;
  ok(initial);
  strictEqual(initial.observations, 30);
  strictEqual(initial.errors, 12);
  strictEqual(initial.errorRate, 0.4);
  strictEqual(initial.baselineObservations, 30);
  strictEqual(initial.baselineErrors, 0);
  strictEqual(initial.baselineErrorRate, 0);
  strictEqual(initial.effectSize, 0.4);
  strictEqual(initial.sessions, 30);
  strictEqual(initial.baselineSessions, 30);
  strictEqual(initial.reliability, "exploratory");
  strictEqual(initial.lastUpdated, 30);
  deepStrictEqual(initial.examples, ["la"]);
  ok(initial.score > 0);
  ok(matchesErrorPattern(initial.definition, "lé", 0));
  strictEqual(matchesErrorPattern(initial.definition, "al", 1), false);
  strictEqual(
    patterns.some(
      (item) =>
        item.definition.kind === "word-position" &&
        item.definition.position === "end",
    ),
    false,
  );
});

test("finds adjacent transitions in unseen words using code-point positions", () => {
  const data = [
    ...sample({ sessionId: "1", word: "éñb", position: 1, error: true }),
    ...sample({ sessionId: "2", word: "añb", position: 1 }),
  ];
  const patterns = discoverErrorPatterns(data);
  const transition = patterns.find(
    ({ definition }) =>
      definition.kind === "previous-character" &&
      definition.intended === "ñ" &&
      definition.previous === "é",
  )!;
  ok(transition);
  strictEqual(transition.reliability, "insufficient");
  strictEqual(transition.baselineObservations, 1);
  ok(matchesErrorPattern(transition.definition, "xéñz", 2));
  strictEqual(matchesErrorPattern(transition.definition, "xéñz", 3), false);
  strictEqual(matchesErrorPattern(transition.definition, "xéñz", -1), false);
  strictEqual(matchesErrorPattern(transition.definition, "xéñz", 2.5), false);
});

test("does not mistake generally difficult characters for contextual patterns", () => {
  const data = Array.from({ length: 40 }, (_, i) =>
    sample({
      sessionId: `s${i}`,
      word: i % 2 ? "la" : "al",
      position: i % 2 ? 0 : 1,
      error: true,
    }),
  ).flat();
  deepStrictEqual(discoverErrorPatterns(data), []);
  deepStrictEqual(discoverErrorPatterns([]), []);
});

test("reports absent comparison data and limits repeated-session reliability", () => {
  const data = Array.from({ length: 50 }, (_, i) =>
    sample({
      sessionId: "single",
      word: "la",
      position: 0,
      textPosition: i * 2,
      error: i < 30,
    }),
  ).flat();
  const initial = discoverErrorPatterns(data).find(
    ({ definition }) =>
      definition.kind === "word-position" &&
      definition.position === "beginning",
  )!;
  strictEqual(initial.baselineObservations, 0);
  strictEqual(initial.baselineErrorRate, null);
  strictEqual(initial.effectSize, null);
  strictEqual(initial.reliability, "insufficient");
  strictEqual(initial.score, 0);
});

test("counts comparison sessions even when they also contain matching positions", () => {
  const data = [
    ...sample({ sessionId: "same", word: "la", position: 0, error: true }),
    ...sample({ sessionId: "same", word: "al", position: 1, textPosition: 3 }),
    ...sample({ sessionId: "other", word: "la", position: 0 }),
  ];
  const initial = discoverErrorPatterns(data).find(
    ({ definition }) =>
      definition.kind === "word-position" &&
      definition.position === "beginning",
  )!;
  strictEqual(initial.observations, 2);
  strictEqual(initial.baselineObservations, 1);
  strictEqual(initial.sessions, 2);
  strictEqual(initial.baselineSessions, 1);
});

test("filters source, language and layout before counting, with stable IDs", () => {
  const data = [
    ...sample({
      sessionId: "a",
      word: "la",
      position: 0,
      error: true,
      timeStamp: 10,
    }),
    ...sample({ sessionId: "b", word: "al", position: 1, timeStamp: 20 }),
    ...sample({
      sessionId: "c",
      word: "la",
      position: 0,
      error: true,
      timeStamp: 30,
      source: "error-training",
    }),
    ...sample({
      sessionId: "d",
      word: "la",
      position: 0,
      error: true,
      timeStamp: 40,
      layoutId: "other",
    }),
    ...sample({
      sessionId: "e",
      word: "la",
      position: 0,
      error: true,
      timeStamp: 50,
      languageId: "other",
    }),
  ];
  const options = { languageId: "test", layoutId: "test" };
  const pattern = discoverErrorPatterns(data, options)[0];
  strictEqual(pattern.observations, 1);
  strictEqual(pattern.lastUpdated, 10);
  strictEqual(pattern.reliability, "insufficient");
  const withTraining = discoverErrorPatterns(data, {
    ...options,
    sources: ["guided", "error-training"],
  }).find((item) => item.id === pattern.id)!;
  strictEqual(withTraining.observations, 2);
  strictEqual(withTraining.lastUpdated, 30);
  throws(
    () => discoverErrorPatterns([{ ...data[0], timeStamp: NaN }]),
    RangeError,
  );
});

test("recognizes beginning and end for single-character words", () => {
  const beginning = {
    kind: "word-position" as const,
    intended: "é",
    position: "beginning" as const,
  };
  const end = { ...beginning, position: "end" as const };
  ok(matchesErrorPattern(beginning, "é", 0));
  ok(matchesErrorPattern(end, "é", 0));
});

test("ranks a repeated association above a sparse high error rate", () => {
  const data = [
    ...Array.from({ length: 60 }, (_, i) =>
      sample({
        sessionId: `common${i}`,
        word: i < 30 ? "la" : "al",
        position: i < 30 ? 0 : 1,
        error: i < 15,
      }),
    ).flat(),
    ...Array.from({ length: 22 }, (_, i) =>
      sample({
        sessionId: `rare${i}`,
        word: i < 2 ? "zb" : "bz",
        position: i < 2 ? 0 : 1,
        error: i < 2,
      }),
    ).flat(),
  ];
  const patterns = discoverErrorPatterns(data);
  const common = patterns.find(
    ({ definition }) =>
      definition.kind === "word-position" &&
      definition.intended === "l" &&
      definition.position === "beginning",
  )!;
  const rare = patterns.find(
    ({ definition }) =>
      definition.kind === "word-position" &&
      definition.intended === "z" &&
      definition.position === "beginning",
  )!;
  strictEqual(rare.errorRate, 1);
  strictEqual(rare.reliability, "insufficient");
  ok(common.score > rare.score);
});

test("matches the following character without assuming a language", () => {
  const definition = {
    kind: "following-character" as const,
    intended: "Ж",
    following: "я",
  };
  ok(matchesErrorPattern(definition, "аЖяб", 1));
  strictEqual(matchesErrorPattern(definition, "аЖб", 1), false);
  strictEqual(matchesErrorPattern(definition, "Ж", 0), false);
});

test("keeps a large single-session association insufficient", () => {
  const data = [
    ...Array.from({ length: 25 }, (_, i) =>
      sample({
        sessionId: "one",
        word: "la",
        position: 0,
        textPosition: i * 4,
        error: i < 10,
      }),
    ).flat(),
    ...Array.from({ length: 25 }, (_, i) =>
      sample({
        sessionId: "one",
        word: "al",
        position: 1,
        textPosition: i * 4 + 3,
      }),
    ).flat(),
  ];
  const initial = discoverErrorPatterns(data).find(
    ({ definition }) =>
      definition.kind === "word-position" &&
      definition.intended === "l" &&
      definition.position === "beginning",
  )!;
  strictEqual(initial.observations, 25);
  strictEqual(initial.baselineObservations, 25);
  strictEqual(initial.sessions, 1);
  strictEqual(initial.baselineSessions, 1);
  strictEqual(initial.reliability, "insufficient");
});

test("discovers transitions from actual recovered word skips", () => {
  function record(text: string, keys: string[], sessionId: string) {
    const input = new TextInput(text, {
      ...textInputSettings,
      spaceSkipsWords: true,
    });
    const observations = keys.map((character, i) => {
      const event = {
        type: "input" as const,
        inputType: "appendChar" as const,
        codePoint: character.codePointAt(0)!,
        timeStamp: i + 1,
        timeToType: 50,
      };
      const beforePosition = input.pos;
      const feedback = input.onInput(event);
      return collectContextualObservation({
        input,
        event,
        beforePosition,
        feedback,
        sessionId,
        layoutId: "test",
        languageId: "test",
        timeStamp: i + 1,
      });
    });
    return classifyContextualObservations(observations, { stopOnError: true });
  }
  const data = [
    ...record("cat dog", ["c", " "], "skip"),
    ...record("bat", ["b", "a", "t"], "correct"),
  ];
  const pattern = discoverErrorPatterns(data).find(
    ({ definition }) =>
      definition.kind === "previous-character" &&
      definition.intended === "a" &&
      definition.previous === "c",
  )!;
  ok(pattern);
  strictEqual(pattern.observations, 1);
  strictEqual(pattern.errors, 1);
  strictEqual(pattern.baselineObservations, 1);
  strictEqual(pattern.baselineErrors, 0);
});
