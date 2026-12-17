/* eslint-disable formatjs/enforce-default-message -- Bundled messages have no defaults. */
import { ok, strictEqual } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createIntl } from "react-intl";
import { isNotNull } from "rich-assert";
import { allLocales } from "./locale.ts";
import { loadMessages } from "./messages.ts";

for (const id of allLocales) {
  test(`load messages [${id}]`, async () => {
    isNotNull(await loadMessages(id));
  });
}

test("compiled catalogs contain the contextual analysis messages", async () => {
  const translations: Record<string, string> = JSON.parse(
    readFileSync(new URL("../translations/en.json", import.meta.url), "utf8"),
  );
  const ids = Object.keys(translations).filter(
    (id) =>
      id.startsWith("settings.contextualData.") ||
      id.startsWith("diagnostics.") ||
      id.startsWith("patterns.") ||
      id.startsWith("patternPractice.") ||
      id === "practice.widget.diagnostics.description",
  );
  ok(ids.includes("settings.contextualData.guided"));
  ok(ids.includes("diagnostics.insufficient"));
  ok(ids.includes("patterns.title"));
  ok(ids.includes("patternPractice.title"));
  const hash = (id: string) =>
    createHash("sha512").update(id).digest("base64").substring(0, 8);

  for (const locale of allLocales) {
    const messages = await loadMessages(locale);
    for (const id of ids) {
      ok(Object.hasOwn(messages, hash(id)), `${locale} is missing ${id}`);
    }
  }

  const intl = createIntl({ locale: "en", messages: await loadMessages("en") });
  strictEqual(
    intl.formatMessage({ id: hash("settings.contextualData.guided") }),
    "Collect contextual data from guided lessons",
  );
  strictEqual(
    intl.formatMessage({ id: hash("diagnostics.title") }),
    "Error prediction diagnostics",
  );
  strictEqual(
    intl.formatMessage(
      { id: hash("patterns.counts") },
      { errors: 2, observations: 5, rate: "40%", sessions: 1 },
    ),
    "2 / 5 errors (40%); 1 session",
  );
  strictEqual(
    intl.formatMessage({ id: hash("patternPractice.title") }),
    "Pattern-targeted practice",
  );
  strictEqual(
    intl.formatMessage(
      { id: hash("diagnostics.insufficient") },
      { sessions: 1 },
    ),
    "Found 1 completed guided lesson for this language and layout. At least two are required; substantially more are needed for meaningful results.",
  );
});
