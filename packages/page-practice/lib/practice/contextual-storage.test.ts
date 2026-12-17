import { deepStrictEqual } from "node:assert";
import { test } from "node:test";
import { TextInput, textInputSettings } from "@keybr/textinput";
import { collectContextualObservation } from "./contextual-data.ts";
import {
  ContextualDataStorage,
  contextualUserKey,
} from "./contextual-storage.ts";

test("persists contextual observations separately for each user", async () => {
  const first = new ContextualDataStorage(contextualUserKey("first"));
  const second = new ContextualDataStorage(contextualUserKey("second"));
  const anonymous = new ContextualDataStorage(contextualUserKey(null));
  const input = new TextInput("cat", textInputSettings);
  const event = {
    type: "input" as const,
    inputType: "appendChar" as const,
    codePoint: 99,
    timeStamp: 1,
    timeToType: 1,
  };
  const feedback = input.onInput(event);
  const observation = collectContextualObservation({
    input,
    event,
    beforePosition: 0,
    feedback,
    sessionId: "session",
    layoutId: "test",
    languageId: "en",
    timeStamp: 1000,
  });
  await Promise.all([first.clear(), second.clear(), anonymous.clear()]);
  await first.append([observation]);
  await second.append([observation]);
  await anonymous.append([observation]);

  deepStrictEqual(await first.load(), [observation]);
  await first.clear();
  deepStrictEqual(await first.load(), []);
  deepStrictEqual(await second.load(), [observation]);
  deepStrictEqual(await anonymous.load(), [observation]);

  await Promise.all([second.clear(), anonymous.clear()]);
});
