import { strictEqual } from "node:assert";
import { test } from "node:test";
import { FakeIntlProvider } from "@keybr/intl";
import { keyboardProps } from "@keybr/keyboard";
import { lessonProps, LessonType } from "@keybr/lesson";
import { type PageData, PageDataContext } from "@keybr/pages-shared";
import { FakePhoneticModel } from "@keybr/phonetic-model";
import { PhoneticModelLoader } from "@keybr/phonetic-model-loader";
import { FakeResultContext, ResultFaker } from "@keybr/result";
import {
  FakeSettingsContext,
  Settings,
  SettingsContext,
} from "@keybr/settings";
import { TextInput, textInputSettings } from "@keybr/textinput";
import { ViewContext } from "@keybr/widget";
import { fireEvent, render } from "@testing-library/react";
import { isNotNull } from "rich-assert";
import { collectContextualObservation } from "../practice/contextual-data.ts";
import { ContextualDataStorage } from "../practice/contextual-storage.ts";
import { SettingsScreen } from "./SettingsScreen.tsx";

const faker = new ResultFaker();

test("render", async () => {
  PhoneticModelLoader.loader = FakePhoneticModel.loader;

  const r = render(
    <FakeIntlProvider>
      <FakeSettingsContext>
        <PageDataContext.Provider value={{ user: null } as PageData}>
          <FakeResultContext initialResults={faker.nextResultList(100)}>
            <SettingsScreen />
          </FakeResultContext>
        </PageDataContext.Provider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );

  isNotNull(await r.findByText("Lessons"));
  isNotNull(await r.findByText("Typing"));
  isNotNull(await r.findByText("Keyboard"));
  isNotNull(await r.findByText("Miscellaneous"));

  fireEvent.click(r.getByText("Lessons"));

  isNotNull(r.queryByText("Lesson options"));
  isNotNull(r.queryByText("Lesson preview"));

  fireEvent.click(r.getByText("Typing"));

  isNotNull(r.queryByText("Typing options"));

  fireEvent.click(r.getByText("Keyboard"));

  isNotNull(r.queryByText("Options"));
  isNotNull(r.queryByText("Preview"));

  fireEvent.click(r.getByText("Miscellaneous"));

  isNotNull(r.queryByText("Interface options"));

  r.unmount();
});

test("opens pattern selection directly in lesson settings without changing the regular lesson type", async () => {
  PhoneticModelLoader.loader = FakePhoneticModel.loader;
  const settings = new Settings().set(lessonProps.type, LessonType.CODE);
  const storage = new ContextualDataStorage("user:settings-pattern");
  await storage.clear();
  try {
    const observations = Array.from({ length: 40 }, (_, i) => {
      const word = i < 20 ? "add" : "bad";
      const targetPosition = i < 20 ? 0 : 1;
      const input = new TextInput(word, textInputSettings);
      if (targetPosition > 0) {
        input.onInput({
          inputType: "appendChar",
          codePoint: "b".codePointAt(0)!,
          timeStamp: 1,
          timeToType: 50,
        });
      }
      return (i < 8 ? ["x", "a"] : ["a"]).map((character, j) => {
        const event = {
          type: "input" as const,
          inputType: "appendChar" as const,
          codePoint: character.codePointAt(0)!,
          timeStamp: j + 2,
          timeToType: 50,
        };
        const beforePosition = input.pos;
        const feedback = input.onInput(event);
        return collectContextualObservation({
          input,
          event,
          beforePosition,
          feedback,
          sessionId: `s${i}`,
          layoutId: settings.get(keyboardProps.layout).id,
          languageId: settings.get(keyboardProps.language).id,
          timeStamp: i * 100 + j,
        });
      });
    }).flat();
    await storage.append(observations);
    let view = "";
    const saved: Settings[] = [];
    const r = render(
      <FakeIntlProvider>
        <SettingsContext.Provider
          value={{
            settings,
            updateSettings: (next) => {
              saved.push(next);
            },
          }}
        >
          <PageDataContext.Provider
            value={{ user: { id: "settings-pattern" } } as PageData}
          >
            <FakeResultContext>
              <ViewContext.Provider
                value={{
                  setView: (name) => {
                    view = name;
                  },
                }}
              >
                <SettingsScreen />
              </ViewContext.Provider>
            </FakeResultContext>
          </PageDataContext.Provider>
        </SettingsContext.Provider>
      </FakeIntlProvider>,
    );
    fireEvent.click(await r.findByText("Pattern practice"));
    await r.findByRole("group", { name: "Choose patterns to practice" });
    r.getByRole("checkbox", { name: /“a” at the beginning of a word/ });
    fireEvent.click(r.getByRole("button", { name: "Start pattern practice" }));
    r.getByRole("heading", { name: "Type the generated words" });
    strictEqual(settings.get(lessonProps.type), LessonType.CODE);
    fireEvent.click(
      r.getByRole("button", { name: "Back to regular practice" }),
    );
    strictEqual(view, "practice");
    fireEvent.click(r.getByRole("button", { name: "Done" }));
    strictEqual(saved.length, 1);
    strictEqual(saved[0].get(lessonProps.type), LessonType.CODE);
    r.unmount();
  } finally {
    await storage.clear();
  }
});
