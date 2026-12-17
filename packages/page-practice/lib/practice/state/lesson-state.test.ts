import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { Layout, loadKeyboard } from "@keybr/keyboard";
import {
  CustomTextLesson,
  GuidedLesson,
  Lesson,
  lessonProps,
  LessonType,
} from "@keybr/lesson";
import { FakePhoneticModel } from "@keybr/phonetic-model";
import { LCG } from "@keybr/rand";
import { type Result } from "@keybr/result";
import { Settings } from "@keybr/settings";
import { type ContextualObservation } from "../contextual-data.ts";
import { LessonState } from "./lesson-state.ts";
import { Progress } from "./progress.ts";

function completeLesson(settings: Settings, lesson: Lesson) {
  const completed: { result: Result | null } = { result: null };
  let observations: readonly ContextualObservation[] = [];
  const state = new LessonState(
    new Progress(settings, lesson),
    (newResult, _input, newObservations) => {
      completed.result = newResult;
      observations = [...newObservations];
    },
  );
  const characters = state.textInput.chars.map(({ codePoint }) => codePoint);
  for (const [index, codePoint] of characters.entries()) {
    state.onInput({
      type: "input",
      inputType: "appendChar",
      codePoint,
      timeStamp: (index + 1) * 100,
      timeToType: 100,
    });
  }
  ok(completed.result);
  return { result: completed.result, observations };
}

test("guided data collection is on by default and can be disabled", () => {
  const keyboard = loadKeyboard(Layout.EN_US);
  const model = new FakePhoneticModel(["one", "two", "three"]);
  const enabled = new Settings();
  const disabled = enabled.set(lessonProps.guided.collectContextualData, false);
  const rng = Lesson.rng;
  Lesson.rng = LCG(1);
  const a = completeLesson(
    enabled,
    new GuidedLesson(enabled, keyboard, model, ["one", "two", "three"]),
  );
  Lesson.rng = LCG(1);
  const b = completeLesson(
    disabled,
    new GuidedLesson(disabled, keyboard, model, ["one", "two", "three"]),
  );
  Lesson.rng = rng;
  ok(a.observations.length > 0);
  ok(a.observations.every(({ source }) => source === "guided"));
  deepStrictEqual(b.observations, []);
  strictEqual(a.result.errors, 0);
  strictEqual(b.result.errors, 0);
  deepStrictEqual(a.result.histogram, b.result.histogram);
  strictEqual(a.result.length, b.result.length);
  strictEqual(a.result.time, b.result.time);
});

test("custom text is never collected even when guided collection is enabled", () => {
  const settings = new Settings()
    .set(lessonProps.type, LessonType.CUSTOM)
    .set(lessonProps.customText.content, "private text");
  const lesson = new CustomTextLesson(
    settings,
    loadKeyboard(Layout.EN_US),
    new FakePhoneticModel(),
  );
  deepStrictEqual(completeLesson(settings, lesson).observations, []);
});

test("reset discards observations from the abandoned attempt", () => {
  const settings = new Settings();
  const lesson = new GuidedLesson(
    settings,
    loadKeyboard(Layout.EN_US),
    new FakePhoneticModel(["one", "two", "three"]),
    ["one", "two", "three"],
  );
  let observations: readonly ContextualObservation[] = [];
  const state = new LessonState(
    new Progress(settings, lesson),
    (_result, _input, recorded) => {
      observations = recorded;
    },
  );
  const characters = state.textInput.chars.map(({ codePoint }) => codePoint);
  state.onInput({
    type: "input",
    inputType: "appendChar",
    codePoint: 0x78,
    timeStamp: 10,
    timeToType: 10,
  });
  state.resetLesson();
  for (const [index, codePoint] of characters.entries()) {
    state.onInput({
      type: "input",
      inputType: "appendChar",
      codePoint,
      timeStamp: (index + 1) * 100,
      timeToType: 100,
    });
  }
  strictEqual(observations.length, characters.length);
  strictEqual(observations[0].actual, String.fromCodePoint(characters[0]));
});

test("completed guided lessons expose classified errors", () => {
  class FixedGuidedLesson extends GuidedLesson {
    override generate() {
      return "abcd";
    }
  }
  const settings = new Settings();
  const lesson = new FixedGuidedLesson(
    settings,
    loadKeyboard(Layout.EN_US),
    new FakePhoneticModel(),
    [],
  );
  let observations: readonly ContextualObservation[] = [];
  const state = new LessonState(
    new Progress(settings, lesson),
    (_result, _input, recorded) => {
      observations = recorded;
    },
  );
  for (const [index, character] of [..."xbcd"].entries()) {
    state.onInput({
      type: "input",
      inputType: "appendChar",
      codePoint: character.codePointAt(0)!,
      timeStamp: (index + 1) * 100,
      timeToType: 100,
    });
  }
  strictEqual(observations[0].errorType, "substitution");
  strictEqual(observations[0].actual, "x");
  strictEqual(observations[0].intended, "a");
});
