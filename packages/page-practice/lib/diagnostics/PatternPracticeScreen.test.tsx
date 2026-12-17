import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { afterEach, test } from "node:test";
import { FakeIntlProvider } from "@keybr/intl";
import { KeyboardProvider } from "@keybr/keyboard";
import { lessonProps, LessonType } from "@keybr/lesson";
import { type PageData, PageDataContext } from "@keybr/pages-shared";
import { FakePhoneticModel } from "@keybr/phonetic-model";
import { PhoneticModelLoader } from "@keybr/phonetic-model-loader";
import { FakeResultContext, ResultContext } from "@keybr/result";
import { FakeSettingsContext, Settings } from "@keybr/settings";
import { ViewContext } from "@keybr/widget";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { ContextualDataStorage } from "../practice/contextual-storage.ts";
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

test("selects patterns, generates an explainable set, and continues an unsaved session", () => {
  const r = renderBuilder();
  strictEqual(r.queryByLabelText(/“a” before “s”/), null);
  fireEvent.click(r.getByLabelText(/Show patterns with insufficient data/));
  fireEvent.click(r.getByRole("button", { name: "Select all shown" }));
  strictEqual(
    (r.getByLabelText(/“a” before “s”/) as HTMLInputElement).checked,
    true,
  );
  fireEvent.click(
    r.getByRole("button", { name: "Select exploratory patterns" }),
  );
  strictEqual(
    (r.getByLabelText(/“a” before “s”/) as HTMLInputElement).checked,
    false,
  );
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
  r.getByText("Sets completed: 1");
  r.getByRole("heading", { name: "Type the generated words" });
  strictEqual(r.container.querySelector("textarea"), textArea);
  strictEqual(document.activeElement, textArea);
  fireEvent.click(r.getByRole("button", { name: "Return to generated set" }));
  r.getByRole("button", { name: "Start typing this set" });
  r.unmount();
});

test("bulk selection ranks visible patterns by observed error rate", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({
    ...patterns[0],
    id: `pattern-${i}`,
    definition: {
      kind: "previous-character" as const,
      intended: "a",
      previous: String.fromCharCode(97 + i),
    },
    errorRate: (i + 1) / 20,
  }));
  const r = render(
    <FakeIntlProvider>
      <FakeSettingsContext>
        <PatternPracticeBuilder
          patterns={many}
          wordList={["la"]}
          unlocked={new Set([97, 108])}
        />
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  const checkboxes = () => [
    ...r
      .getByRole("group", { name: "Choose patterns to practice" })
      .querySelectorAll<HTMLInputElement>("input"),
  ];
  const checkedLabels = () =>
    checkboxes()
      .filter((item) => item.checked)
      .map((item) => item.closest("label")!.textContent);
  fireEvent.click(r.getByRole("button", { name: "Select top 5" }));
  strictEqual(checkedLabels().length, 5);
  ok(checkedLabels()[0]!.includes("“a” after “l”"));
  ok(checkedLabels()[4]!.includes("“a” after “h”"));
  fireEvent.click(r.getByRole("button", { name: "Select top 10" }));
  strictEqual(checkedLabels().length, 10);
  fireEvent.click(r.getByRole("button", { name: "Select all shown" }));
  strictEqual(checkedLabels().length, 12);
  fireEvent.change(r.getByLabelText("Minimum observed error rate (%)"), {
    target: { value: "50" },
  });
  fireEvent.click(
    r.getByRole("button", { name: "Select at or above threshold" }),
  );
  strictEqual(checkedLabels().length, 3);
  fireEvent.change(r.getByLabelText("Minimum observed error rate (%)"), {
    target: { value: "101" },
  });
  strictEqual(
    r
      .getByRole("button", { name: "Select at or above threshold" })
      .hasAttribute("disabled"),
    true,
  );
});

test("shows first and latest per-pattern errors without saving session data", (t) => {
  const append = t.mock.method(ContextualDataStorage.prototype, "append");
  let savedResults = 0;
  const r = render(
    <FakeIntlProvider>
      <FakeSettingsContext>
        <KeyboardProvider>
          <ResultContext.Provider
            value={{
              results: [],
              appendResults: () => {
                savedResults++;
              },
              clearResults: () => {},
            }}
          >
            <PatternPracticeBuilder
              patterns={[patterns[0]]}
              wordList={["la"]}
              unlocked={new Set([97, 108])}
            />
          </ResultContext.Provider>
        </KeyboardProvider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  fireEvent.change(r.getByLabelText("Words (1–100)"), {
    target: { value: "1" },
  });
  fireEvent.click(r.getByRole("button", { name: "Generate practice" }));
  fireEvent.click(r.getByRole("button", { name: "Start typing this set" }));
  const textarea = r.container.querySelector("textarea")!;
  const type = (text: string) => {
    for (const data of text)
      fireEvent.input(textarea, { inputType: "insertText", data });
  };
  type("lxa");
  r.getByText("Sets completed: 1");
  fireEvent.click(r.getByText("Pattern progress in this session"));
  const row = r.getByRole("row", { name: /“a” after “l”/ });
  deepStrictEqual(
    within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent),
    ["1 / 1 errors (100%)", "1 / 1 errors (100%)"],
  );
  type("la");
  r.getByText("Sets completed: 2");
  deepStrictEqual(
    within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent),
    ["1 / 1 errors (100%)", "0 / 1 errors (0%)"],
  );
  strictEqual(append.mock.callCount(), 0);
  strictEqual(savedResults, 0);
  fireEvent.click(r.getByRole("button", { name: "Return to generated set" }));
  fireEvent.click(r.getByRole("button", { name: "Start typing this set" }));
  r.getByText("Sets completed: 0");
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

test("uses guided keys without changing the selected regular lesson type", async () => {
  PhoneticModelLoader.loader = FakePhoneticModel.loader;
  const settings = new Settings().set(lessonProps.type, LessonType.CODE);
  const storage = new ContextualDataStorage("anonymous");
  await storage.clear();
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
  await r.findByText(/No error patterns are available/);
  strictEqual(settings.get(lessonProps.type), LessonType.CODE);
  fireEvent.click(
    r.getByRole("button", { name: "View detailed error patterns" }),
  );
  strictEqual(view, "patterns");
  r.unmount();
  await storage.clear();
});

test("starts directly after selecting a supported pattern", () => {
  const r = renderBuilder();
  fireEvent.click(r.getByRole("button", { name: "Start pattern practice" }));
  r.getByRole("heading", { name: "Type the generated words" });
  fireEvent.click(r.getByRole("button", { name: "Return to generated set" }));
  r.getByRole("button", { name: "Start typing this set" });
});

test("shows warnings before starting when a selected pattern is unavailable", () => {
  const r = render(
    <FakeIntlProvider>
      <FakeSettingsContext>
        <KeyboardProvider>
          <PatternPracticeBuilder
            patterns={patterns}
            wordList={["la", "as"]}
            unlocked={new Set([..."als"].map((char) => char.codePointAt(0)!))}
          />
        </KeyboardProvider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  fireEvent.click(r.getByLabelText(/Show patterns with insufficient data/));
  fireEvent.click(r.getByRole("button", { name: "Select all shown" }));
  fireEvent.change(r.getByLabelText("Words (1–100)"), {
    target: { value: "1" },
  });
  fireEvent.click(r.getByRole("button", { name: "Start pattern practice" }));
  r.getByText(/selected pattern\(s\) are not represented in this set/);
  strictEqual(
    r.queryByRole("heading", { name: "Type the generated words" }),
    null,
  );
  r.getByRole("button", { name: "Start typing this set" });
});
