import { deepStrictEqual, strictEqual } from "node:assert";
import { test } from "node:test";
import { TextInput, textInputSettings } from "@keybr/textinput";
import { type IInputEvent } from "@keybr/textinput-events";
import { collectContextualObservation } from "./contextual-data.ts";

function observe(
  input: TextInput,
  inputType: IInputEvent["inputType"],
  character = "",
) {
  const event: IInputEvent = {
    type: "input",
    timeStamp: 10,
    inputType,
    codePoint: character.codePointAt(0) ?? 0,
    timeToType: 35,
  };
  const beforePosition = input.pos;
  const feedback = input.onInput(event);
  return collectContextualObservation({
    input,
    event,
    beforePosition,
    feedback,
    sessionId: "session",
    layoutId: "test",
    languageId: "en",
    timeStamp: 1000,
  });
}

test("records accepted characters and code point word context", () => {
  const input = new TextInput("𐐀ab cat", textInputSettings);
  observe(input, "appendChar", "𐐀");
  const observation = observe(input, "appendChar", "a");
  strictEqual(observation.word, "𐐀ab");
  strictEqual(observation.position, 1);
  strictEqual(observation.previous, "𐐀");
  strictEqual(observation.following, "b");
  strictEqual(observation.intended, "a");
  strictEqual(observation.actual, "a");
  strictEqual(observation.errorType, "correct");
  strictEqual(observation.timeToType, 35);
  strictEqual(observation.inputTimeStamp, 10);
  strictEqual(observation.timeStamp, 1000);
  strictEqual(observation.acceptedSteps[0].position, 1);
});

test("preserves wrong input and edits without guessing its classification", () => {
  const input = new TextInput("cat", {
    ...textInputSettings,
    stopOnError: false,
    forgiveErrors: false,
  });
  const error = observe(input, "appendChar", "x");
  const correction = observe(input, "clearChar");
  const accepted = observe(input, "appendChar", "c");
  strictEqual(error.intended, "c");
  strictEqual(error.actual, "x");
  strictEqual(error.errorType, "other");
  strictEqual(correction.inputType, "clearChar");
  strictEqual(correction.actual, null);
  strictEqual(accepted.acceptedSteps[0].typo, true);
  strictEqual(accepted.errorType, "other");
});

test("records all recovered steps after a skipped character", () => {
  const input = new TextInput("abcd", textInputSettings);
  const events = ["b", "c", "d"].map((char) =>
    observe(input, "appendChar", char),
  );
  const recovery = events[2];
  strictEqual(recovery.errorType, "other");
  strictEqual(recovery.textPosition, 0);
  strictEqual(recovery.nextTextPosition, 4);
  deepStrictEqual(
    recovery.acceptedSteps.map(({ position, typo }) => [position, typo]),
    [
      [0, true],
      [1, false],
      [2, false],
      [3, false],
    ],
  );
});

test("records word skips and word boundaries", () => {
  const input = new TextInput("cat dog", {
    ...textInputSettings,
    spaceSkipsWords: true,
  });
  observe(input, "appendChar", "c");
  const skip = observe(input, "appendChar", " ");
  strictEqual(skip.word, "cat");
  strictEqual(skip.position, 1);
  strictEqual(skip.actual, " ");
  strictEqual(skip.nextTextPosition, 4);
  deepStrictEqual(
    skip.acceptedSteps.map(({ position, typo }) => [position, typo]),
    [
      [1, true],
      [2, true],
      [3, false],
    ],
  );
  const next = observe(input, "appendChar", "d");
  strictEqual(next.word, "dog");
  strictEqual(next.position, 0);
  strictEqual(next.textPosition, 4);
});

test("preserves transposed and duplicated input sequences for later alignment", () => {
  const transposed = new TextInput("abcd", textInputSettings);
  const transposeEvents = ["b", "a", "c", "d"].map((char) =>
    observe(transposed, "appendChar", char),
  );
  deepStrictEqual(
    transposeEvents.map(({ actual }) => actual),
    ["b", "a", "c", "d"],
  );
  strictEqual(transposeEvents[0].errorType, "other");

  const duplicated = new TextInput("abc", textInputSettings);
  observe(duplicated, "appendChar", "a");
  const duplicate = observe(duplicated, "appendChar", "a");
  strictEqual(duplicate.actual, "a");
  strictEqual(duplicate.intended, "b");
  strictEqual(duplicate.previous, "a");
  strictEqual(duplicate.errorType, "other");
});
