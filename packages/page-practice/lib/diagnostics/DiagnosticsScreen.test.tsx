import { strictEqual } from "node:assert";
import { test } from "node:test";
import { FakeIntlProvider } from "@keybr/intl";
import { keyboardProps } from "@keybr/keyboard";
import { type PageData, PageDataContext } from "@keybr/pages-shared";
import { FakeSettingsContext, Settings } from "@keybr/settings";
import { TextInput, textInputSettings } from "@keybr/textinput";
import { ViewContext } from "@keybr/widget";
import { fireEvent, render, within } from "@testing-library/react";
import { collectContextualObservation } from "../practice/contextual-data.ts";
import { ContextualDataStorage } from "../practice/contextual-storage.ts";
import { Controls } from "../practice/Controls.tsx";
import { evaluateTemporalPredictions } from "../practice/prediction-evaluation.ts";
import { DiagnosticsScreen } from "./DiagnosticsScreen.tsx";

const settings = new Settings();
const languageId = settings.get(keyboardProps.language).id;
const layoutId = settings.get(keyboardProps.layout).id;

function session(sessionId: string, timeStamp: number, error: boolean) {
  const input = new TextInput("ab", textInputSettings);
  return (error ? ["x", "a", "b"] : ["a", "b"]).map((character, index) => {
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
      sessionId,
      layoutId,
      languageId,
      timeStamp: timeStamp + index,
    });
  });
}

function renderScreen(userId: string | null = null) {
  let view = "";
  const result = render(
    <FakeIntlProvider>
      <FakeSettingsContext initialSettings={settings}>
        <PageDataContext.Provider
          value={{ user: userId == null ? null : { id: userId } } as PageData}
        >
          <ViewContext.Provider
            value={{
              setView: (name) => {
                view = name;
              },
            }}
          >
            <DiagnosticsScreen />
          </ViewContext.Provider>
        </PageDataContext.Provider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  return { ...result, getView: () => view };
}

test("opens diagnostics from practice and returns to practice", async () => {
  let view = "";
  const r = render(
    <FakeIntlProvider>
      <FakeSettingsContext>
        <ViewContext.Provider
          value={{
            setView: (name) => {
              view = name;
            },
          }}
        >
          <Controls
            onChangeView={() => {}}
            onResetLesson={() => {}}
            onSkipLesson={() => {}}
            onHelp={() => {}}
          />
        </ViewContext.Provider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  fireEvent.click(
    r.getByTitle("Error diagnostics (leaves the current unfinished lesson)."),
  );
  strictEqual(view, "diagnostics");
  r.unmount();

  const screen = renderScreen();
  fireEvent.click(
    screen.getByRole("button", { name: "Browse error patterns" }),
  );
  strictEqual(screen.getView(), "patterns");
  fireEvent.click(screen.getByRole("button", { name: "Back to practice" }));
  strictEqual(screen.getView(), "practice");
  screen.unmount();
});

test("reports insufficient local guided data without counting other sources or accounts", async () => {
  const anonymous = new ContextualDataStorage("anonymous");
  const account = new ContextualDataStorage("user:diagnostics-test");
  await anonymous.clear();
  await account.clear();
  try {
    await anonymous.append([
      ...session("one", 100, false),
      ...session("training", 200, false).map((item) => ({
        ...item,
        source: "error-training" as const,
      })),
      ...session("other-layout", 300, false).map((item) => ({
        ...item,
        layoutId: "other",
      })),
      ...session("other-language", 350, false).map((item) => ({
        ...item,
        languageId: "other",
      })),
    ]);
    await account.append(session("account", 400, false));
    const r = renderScreen();
    await r.findByText(/Found 1 completed guided lesson for/);
    strictEqual(r.queryByText("Character log loss"), null);
    r.unmount();
  } finally {
    await anonymous.clear();
    await account.clear();
  }
});

test("compares held-out local data and shows sample and calibration counts", async () => {
  const storage = new ContextualDataStorage("anonymous");
  await storage.clear();
  try {
    const observations = [
      ...session("one", 100, false),
      ...session("two", 200, false),
      ...session("three", 300, true),
    ];
    await storage.append(observations);
    const r = renderScreen();
    await r.findByText(
      "Earlier lessons used for training: 2. Later lessons held out for testing: 1.",
    );
    r.getByText(
      "Held-out character positions: 2; errors: 1; complete words: 1.",
    );
    const row = r.getByRole("row", { name: /Character log loss/ });
    const cells = within(row).getAllByRole("cell");
    const expected = evaluateTemporalPredictions(observations);
    strictEqual(
      cells[0].textContent,
      expected.baseline.character.logLoss!.toFixed(3),
    );
    strictEqual(
      cells[1].textContent,
      expected.contextual.character.logLoss!.toFixed(3),
    );
    r.getByRole("heading", { name: "Character calibration" });
    r.getByRole("heading", { name: "Held-out word risk comparison" });
    const errorRow = r.getByRole("row", { name: /Words with errors/ });
    strictEqual(within(errorRow).getAllByRole("cell")[0].textContent, "1");
    r.getByText(
      "Words with multiple error positions: 0. Partially observed words excluded: 0.",
    );
    r.getByText(/differences alone do not prove improvement/);
    r.unmount();
  } finally {
    await storage.clear();
  }
});

test("uses the signed-in account's history instead of anonymous data", async () => {
  const anonymous = new ContextualDataStorage("anonymous");
  const account = new ContextualDataStorage("user:diagnostics-test");
  await anonymous.clear();
  await account.clear();
  try {
    await anonymous.append(session("anonymous", 100, false));
    await account.append([
      ...session("account-one", 100, false),
      ...session("account-two", 200, true),
    ]);
    const r = renderScreen("diagnostics-test");
    await r.findByText(
      "Earlier lessons used for training: 1. Later lessons held out for testing: 1.",
    );
    r.getByText(
      "Held-out character positions: 2; errors: 1; complete words: 1.",
    );
    r.unmount();
  } finally {
    await anonymous.clear();
    await account.clear();
  }
});

test("surfaces evaluation errors rather than displaying a result", async () => {
  const storage = new ContextualDataStorage("anonymous");
  await storage.clear();
  try {
    await storage.append([
      ...session("one", 100, false),
      ...session("two", 100, false),
    ]);
    const r = renderScreen();
    await r.findByRole("alert");
    strictEqual(r.queryByText("Character log loss"), null);
    r.unmount();
  } finally {
    await storage.clear();
  }
});
