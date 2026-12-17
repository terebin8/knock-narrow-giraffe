import { strictEqual } from "node:assert";
import { test } from "node:test";
import { FakeIntlProvider } from "@keybr/intl";
import { lessonProps } from "@keybr/lesson";
import { type PageData, PageDataContext } from "@keybr/pages-shared";
import { FakeSettingsContext, useSettings } from "@keybr/settings";
import { TextInput, textInputSettings } from "@keybr/textinput";
import { fireEvent, render } from "@testing-library/react";
import { collectContextualObservation } from "../practice/contextual-data.ts";
import { ContextualDataStorage } from "../practice/contextual-storage.ts";
import { MiscSettings } from "./MiscSettings.tsx";

function SettingValue() {
  const { settings } = useSettings();
  return (
    <output data-testid="collect-value">
      {String(settings.get(lessonProps.guided.collectContextualData))}
    </output>
  );
}

test("guided data collection can be switched off and local data deleted", async () => {
  const storage = new ContextualDataStorage("anonymous");
  await storage.clear();
  const input = new TextInput("ab", textInputSettings);
  const event = {
    type: "input" as const,
    inputType: "appendChar" as const,
    codePoint: 97,
    timeStamp: 10,
    timeToType: 10,
  };
  const feedback = input.onInput(event);
  await storage.append([
    collectContextualObservation({
      input,
      event,
      beforePosition: 0,
      feedback,
      sessionId: "test",
      layoutId: "test",
      languageId: "en",
      timeStamp: 100,
    }),
  ]);
  const confirm = window.confirm;
  window.confirm = () => true;
  try {
    const r = render(
      <FakeIntlProvider>
        <PageDataContext.Provider value={{ user: null } as PageData}>
          <FakeSettingsContext>
            <SettingValue />
            <MiscSettings />
          </FakeSettingsContext>
        </PageDataContext.Provider>
      </FakeIntlProvider>,
    );
    strictEqual(r.getByTestId("collect-value").textContent, "true");
    fireEvent.click(
      r.getByRole("checkbox", {
        name: "Collect contextual data from guided lessons",
      }),
    );
    strictEqual(r.getByTestId("collect-value").textContent, "false");
    fireEvent.click(
      r.getByRole("button", {
        name: "Delete contextual data from this browser",
      }),
    );
    await r.findByText("Contextual typing data deleted from this browser.");
    strictEqual((await storage.load()).length, 0);
    r.unmount();
  } finally {
    window.confirm = confirm;
    await storage.clear();
  }
});
