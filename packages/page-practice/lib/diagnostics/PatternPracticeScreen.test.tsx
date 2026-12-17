import { deepStrictEqual, strictEqual } from "node:assert";
import { afterEach, test } from "node:test";
import { FakeIntlProvider } from "@keybr/intl";
import { KeyboardProvider } from "@keybr/keyboard";
import { lessonProps, LessonType } from "@keybr/lesson";
import { type PageData, PageDataContext } from "@keybr/pages-shared";
import { FakePhoneticModel } from "@keybr/phonetic-model";
import { PhoneticModelLoader } from "@keybr/phonetic-model-loader";
import { FakeResultContext } from "@keybr/result";
import { FakeSettingsContext, Settings } from "@keybr/settings";
import { ViewContext } from "@keybr/widget";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { type DiscoveredErrorPattern } from "../practice/error-patterns.ts";
import {
  PatternPracticeBuilder,
  PatternPracticeScreen,
} from "./PatternPracticeScreen.tsx";

afterEach(cleanup);

const patterns: readonly DiscoveredErrorPattern[] = [
  {
    id: "after-l-a",
    description: "a after l",
    definition: { kind: "previous-character", intended: "a", previous: "l" },
    observations: 30,
    errors: 10,
    errorRate: 1 / 3,
    sessions: 10,
    baselineObservations: 100,
    baselineErrors: 5,
    baselineSessions: 10,
    baselineErrorRate: 0.05,
    effectSize: 1 / 3 - 0.05,
    reliability: "exploratory",
    score: 0.1,
    examples: ["la"],
    lastUpdated: 100,
  },
  {
    id: "a-before-s",
    description: "a before s",
    definition: { kind: "following-character", intended: "a", following: "s" },
    observations: 20,
    errors: 8,
    errorRate: 0.4,
    sessions: 7,
    baselineObservations: 100,
    baselineErrors: 5,
    baselineSessions: 10,
    baselineErrorRate: 0.05,
    effectSize: 0.35,
    reliability: "insufficient",
    score: 0.08,
    examples: ["as"],
    lastUpdated: 100,
  },
];

function renderBuilder() {
  return render(
    <FakeIntlProvider>
      <FakeSettingsContext>
        <KeyboardProvider>
          <PatternPracticeBuilder
            patterns={patterns}
            wordList={["la", "las", "as", "pa", "laX"]}
            unlocked={new Set([..."alsp"].map((char) => char.codePointAt(0)!))}
          />
        </KeyboardProvider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
}

test("selects patterns, generates an explainable set, and completes an unsaved session", () => {
  const r = renderBuilder();
  fireEvent.click(r.getByLabelText(/“a” before “s”/));
  fireEvent.click(r.getByRole("button", { name: "Generate practice" }));
  r.getByText(/Generated 20 words from 4 eligible dictionary words/);
  r.getByText(/words match selected patterns/);
  r.getAllByText("la", { selector: "strong" });
  r.getAllByText("as", { selector: "strong" });
  deepStrictEqual(r.queryByText("laX", { selector: "strong" }), null);
  const generatedText = [...r.container.querySelectorAll("ol li strong")]
    .map((element) => element.textContent)
    .join(" ");

  fireEvent.click(r.getByRole("button", { name: "Start typing this set" }));
  r.getByRole("heading", { name: "Type the generated words" });
  r.getByText(/of \d+ characters/);
  const textArea = r.container.querySelector("textarea");
  strictEqual(textArea == null, false);
  for (const character of generatedText) {
    fireEvent.input(textArea!, {
      inputType: "insertText",
      data: character,
    });
  }
  r.getByRole("heading", { name: "Practice set complete" });
  r.getByText("Mistyped or skipped character positions: 0.");
  r.getByText(
    /was not saved and did not change your regular lesson statistics/,
  );
  fireEvent.click(r.getByRole("button", { name: "Back to generated set" }));
  r.getByRole("button", { name: "Start typing this set" });
  r.unmount();
});

test("invalid inputs and empty pattern selection cannot generate a set", () => {
  const r = renderBuilder();
  fireEvent.change(r.getByLabelText("Words (1–100)"), {
    target: { value: "101" },
  });
  r.getByRole("alert");
  strictEqual(
    r
      .getByRole("button", { name: "Generate practice" })
      .hasAttribute("disabled"),
    true,
  );
  fireEvent.change(r.getByLabelText("Words (1–100)"), {
    target: { value: "20" },
  });
  fireEvent.click(r.getByLabelText(/“a” after “l”/));
  strictEqual(
    r
      .getByRole("button", { name: "Generate practice" })
      .hasAttribute("disabled"),
    true,
  );
  r.unmount();
});

test("reports when a selected pattern cannot match the available unlocked dictionary words", () => {
  const r = render(
    <FakeIntlProvider>
      <FakeSettingsContext>
        <PatternPracticeBuilder
          patterns={[patterns[0]]}
          wordList={["pa"]}
          unlocked={new Set([..."alsp"].map((char) => char.codePointAt(0)!))}
        />
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  fireEvent.click(r.getByRole("button", { name: "Generate practice" }));
  r.getByText(/No dictionary words match the selected patterns/);
  r.unmount();
});

test("explains that practice requires Guided lessons", async () => {
  PhoneticModelLoader.loader = FakePhoneticModel.loader;
  const settings = new Settings().set(lessonProps.type, LessonType.CODE);
  let view = "";
  const r = render(
    <FakeIntlProvider>
      <FakeSettingsContext initialSettings={settings}>
        <PageDataContext.Provider value={{ user: null } as PageData}>
          <FakeResultContext>
            <ViewContext.Provider
              value={{
                setView: (name) => {
                  view = name;
                },
              }}
            >
              <PatternPracticeScreen />
            </ViewContext.Provider>
          </FakeResultContext>
        </PageDataContext.Provider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  await r.findByText(/available when the current lesson type is Guided/);
  fireEvent.click(r.getByRole("button", { name: "Back to error patterns" }));
  strictEqual(view, "patterns");
  r.unmount();
});
