import { strictEqual } from "node:assert";
import { test } from "node:test";
import { FakeIntlProvider } from "@keybr/intl";
import { keyboardProps } from "@keybr/keyboard";
import { type PageData, PageDataContext } from "@keybr/pages-shared";
import { FakeSettingsContext, Settings } from "@keybr/settings";
import { Feedback } from "@keybr/textinput";
import { ViewContext } from "@keybr/widget";
import { fireEvent, render, within } from "@testing-library/react";
import { type ContextualObservation } from "../practice/contextual-data.ts";
import { ContextualDataStorage } from "../practice/contextual-storage.ts";
import { PatternsScreen } from "./PatternsScreen.tsx";

const settings = new Settings();
const languageId = settings.get(keyboardProps.language).id;
const layoutId = settings.get(keyboardProps.layout).id;

function sample(
  sessionId: string,
  word: string,
  position: number,
  error: boolean,
): ContextualObservation[] {
  const intended = [...word][position];
  const correct: ContextualObservation = {
    version: 1,
    sessionId,
    source: "guided",
    timeStamp: 100,
    inputTimeStamp: 100,
    layoutId,
    languageId,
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
        timeStamp: 100,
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
          nextTextPosition: position,
          errorType: "substitution",
          acceptedSteps: [],
        },
        correct,
      ]
    : [correct];
}

function renderScreen(userId: string) {
  let view = "";
  const result = render(
    <FakeIntlProvider>
      <FakeSettingsContext initialSettings={settings}>
        <PageDataContext.Provider value={{ user: { id: userId } } as PageData}>
          <ViewContext.Provider
            value={{
              setView: (name) => {
                view = name;
              },
            }}
          >
            <PatternsScreen />
          </ViewContext.Provider>
        </PageDataContext.Provider>
      </FakeSettingsContext>
    </FakeIntlProvider>,
  );
  return { ...result, getView: () => view };
}

test("shows current guided patterns and their comparison, with filters and navigation", async () => {
  const storage = new ContextualDataStorage("user:pattern-ui");
  const other = new ContextualDataStorage("user:pattern-other");
  await storage.clear();
  await other.clear();
  try {
    await storage.append([
      ...Array.from({ length: 40 }, (_, i) =>
        sample(`s${i}`, i < 20 ? "la" : "al", i < 20 ? 0 : 1, i < 8),
      ).flat(),
      ...sample("source", "la", 0, true).map((item) => ({
        ...item,
        source: "error-training" as const,
      })),
      ...sample("layout", "la", 0, true).map((item) => ({
        ...item,
        layoutId: "other",
      })),
      ...sample("language", "la", 0, true).map((item) => ({
        ...item,
        languageId: "other",
      })),
    ]);
    await other.append(sample("other", "la", 0, true));
    const r = renderScreen("pattern-ui");
    const row = await r.findByRole("row", {
      name: /“l” at the beginning of a word/,
    });
    const cells = within(row).getAllByRole("cell");
    strictEqual(cells[0].textContent, "8 / 20 errors (40%); 20 sessions");
    strictEqual(cells[1].textContent, "0 / 20 errors (0%); 20 sessions");
    strictEqual(cells[2].textContent, "40 percentage points");
    strictEqual(cells[3].textContent, "Exploratory");
    strictEqual(cells[4].textContent, "la");
    fireEvent.change(r.getByLabelText("Sort by"), {
      target: { value: "errorRate" },
    });
    fireEvent.change(r.getByLabelText("Minimum observations"), {
      target: { value: "21" },
    });
    r.getByText("No patterns match these filters.");
    fireEvent.change(r.getByLabelText("Minimum observations"), {
      target: { value: "-1" },
    });
    r.getByRole("alert");
    fireEvent.change(r.getByLabelText("Minimum observations"), {
      target: { value: "0" },
    });
    fireEvent.change(r.getByLabelText("Minimum error rate (%)"), {
      target: { value: "101" },
    });
    r.getByRole("alert");
    fireEvent.click(r.getByRole("button", { name: "Build targeted practice" }));
    strictEqual(r.getView(), "pattern-practice");
    fireEvent.click(r.getByRole("button", { name: "Back to diagnostics" }));
    strictEqual(r.getView(), "diagnostics");
    r.unmount();
  } finally {
    await storage.clear();
    await other.clear();
  }
});

test("shows insufficient evidence when no comparison context exists", async () => {
  const storage = new ContextualDataStorage("user:pattern-no-baseline");
  await storage.clear();
  try {
    await storage.append(sample("one", "la", 0, true));
    const r = renderScreen("pattern-no-baseline");
    const row = await r.findByRole("row", {
      name: /“l” at the beginning of a word/,
    });
    const cells = within(row).getAllByRole("cell");
    strictEqual(
      cells[1].textContent,
      "0 / 0 errors (Not available); 0 sessions",
    );
    strictEqual(cells[2].textContent, "Not available");
    strictEqual(cells[3].textContent, "Insufficient data");
    r.unmount();
  } finally {
    await storage.clear();
  }
});

test("distinguishes empty history from a storage error", async () => {
  const storage = new ContextualDataStorage("user:pattern-error");
  await storage.clear();
  try {
    const empty = renderScreen("pattern-error");
    await empty.findByText(
      /No error patterns found in the current guided history/,
    );
    empty.unmount();

    await storage.append(
      sample("invalid", "la", 0, true).map((item) => ({
        ...item,
        timeStamp: NaN,
      })),
    );
    const failed = renderScreen("pattern-error");
    await failed.findByRole("alert");
    strictEqual(failed.queryByText(/No error patterns found/), null);
    failed.unmount();
  } finally {
    await storage.clear();
  }
});

test("paginates patterns and resets the page when filtering", async () => {
  const storage = new ContextualDataStorage("user:pattern-pages");
  await storage.clear();
  try {
    await storage.append([
      ...Array.from("abcdefghijklmnopqrstuvwxyz", (letter, i) =>
        sample(`error${i}`, `a${letter}`, 0, true),
      ).flat(),
      ...Array.from({ length: 26 }, (_, i) =>
        sample(`correct${i}`, "aZ", 0, false),
      ).flat(),
    ]);
    const r = renderScreen("pattern-pages");
    await r.findByText("Page 1 of 2");
    fireEvent.click(r.getByRole("button", { name: "Next" }));
    r.getByText("Page 2 of 2");
    fireEvent.change(r.getByLabelText("Minimum observations"), {
      target: { value: "2" },
    });
    strictEqual(r.queryByText("Page 2 of 2"), null);
    r.unmount();
  } finally {
    await storage.clear();
  }
});
