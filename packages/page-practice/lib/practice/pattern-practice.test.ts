import { deepStrictEqual, ok, strictEqual, throws } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Layout, loadKeyboard } from "@keybr/keyboard";
import { GuidedLesson } from "@keybr/lesson";
import { FakePhoneticModel } from "@keybr/phonetic-model";
import { LCG } from "@keybr/rand";
import { makeKeyStatsMap } from "@keybr/result";
import { Settings } from "@keybr/settings";
import { type ErrorPatternDefinition } from "./error-patterns.ts";
import {
  generatePatternPractice,
  unlockedCodePoints,
} from "./pattern-practice.ts";

const patterns: ErrorPatternDefinition[] = [
  { kind: "previous-character", intended: "a", previous: "l" },
  { kind: "following-character", intended: "a", following: "s" },
];
const unlocked = new Set([..."alsp"].map((char) => char.codePointAt(0)!));

test("generates a reproducible mixture, identifies matching positions and respects the unlocked alphabet", () => {
  const options = {
    wordList: ["la", "las", "as", "pa", "pa", "laX", "", "a la"],
    unlocked,
    patterns,
    wordCount: 11,
    minimumTargetFraction: 0.7,
  };
  const result = generatePatternPractice({ ...options, random: LCG(42) });
  deepStrictEqual(
    result,
    generatePatternPractice({ ...options, random: LCG(42) }),
  );
  strictEqual(result.status, "ready");
  if (result.status !== "ready") return;
  strictEqual(result.words.length, 11);
  strictEqual(result.eligibleWordCount, 4);
  strictEqual(result.matchingWordCount, 3);
  strictEqual(
    result.words.filter(({ matches }) => matches.length > 0).length,
    8,
  );
  ok(
    result.words.every(({ word }) =>
      [...word].every((char) => unlocked.has(char.codePointAt(0)!)),
    ),
  );
  deepStrictEqual(result.unmatchedPatternIndices, []);
  deepStrictEqual(result.unrepresentedPatternIndices, []);
  for (const { word, matches } of result.words) {
    if (word === "las") {
      deepStrictEqual(matches, [
        { patternIndex: 0, positions: [1] },
        { patternIndex: 1, positions: [1] },
      ]);
    }
    if (word === "pa") deepStrictEqual(matches, []);
  }
});

test("reports missing targets and represents available patterns when the target quota is small", () => {
  const result = generatePatternPractice({
    wordList: ["la", "as", "pa"],
    unlocked,
    patterns: [
      ...patterns,
      { kind: "word-position", intended: "z", position: "beginning" },
    ],
    wordCount: 4,
    minimumTargetFraction: 0.1,
    random: LCG(1),
  });
  strictEqual(result.status, "ready");
  if (result.status !== "ready") return;
  deepStrictEqual(result.unmatchedPatternIndices, [2]);
  deepStrictEqual(result.unrepresentedPatternIndices, [2]);
  strictEqual(
    result.words.filter(({ matches }) => matches.length > 0).length,
    2,
  );
});

test("reports unavailable instead of relaxing the pattern or alphabet", () => {
  const options = { patterns, wordCount: 5, minimumTargetFraction: 0.5 };
  deepStrictEqual(
    generatePatternPractice({
      ...options,
      wordList: ["laX"],
      unlocked,
      random: LCG(1),
    }),
    {
      status: "unavailable",
      reason: "no-eligible-words",
      eligibleWordCount: 0,
      unmatchedPatternIndices: [0, 1],
    },
  );
  deepStrictEqual(
    generatePatternPractice({
      ...options,
      wordList: ["pa"],
      unlocked,
      random: LCG(1),
    }),
    {
      status: "unavailable",
      reason: "no-matching-words",
      eligibleWordCount: 1,
      unmatchedPatternIndices: [0, 1],
    },
  );
});

test("repeats eligible targets when necessary and uses code-point positions", () => {
  const result = generatePatternPractice({
    wordList: ["😀aa"],
    unlocked: new Set([..."😀a"].map((char) => char.codePointAt(0)!)),
    patterns: [{ kind: "previous-character", intended: "a", previous: "😀" }],
    wordCount: 5,
    minimumTargetFraction: 0.6,
    random: LCG(2),
  });
  strictEqual(result.status, "ready");
  if (result.status !== "ready") return;
  strictEqual(result.words.length, 5);
  ok(
    result.words.every(
      ({ word, matches }) => word === "😀aa" && matches[0].positions[0] === 1,
    ),
  );
});

test("reports all matching positions in a word", () => {
  const result = generatePatternPractice({
    wordList: ["lili"],
    unlocked: new Set([..."li"].map((char) => char.codePointAt(0)!)),
    patterns: [{ kind: "previous-character", intended: "i", previous: "l" }],
    wordCount: 1,
    minimumTargetFraction: 1,
    random: LCG(1),
  });
  strictEqual(result.status, "ready");
  if (result.status !== "ready") return;
  deepStrictEqual(result.words[0].matches, [
    { patternIndex: 0, positions: [1, 3] },
  ]);
});

test("reports patterns omitted when there are more targets than word slots", () => {
  const result = generatePatternPractice({
    wordList: ["la", "as"],
    unlocked,
    patterns,
    wordCount: 1,
    minimumTargetFraction: 1,
    random: LCG(1),
  });
  strictEqual(result.status, "ready");
  if (result.status !== "ready") return;
  deepStrictEqual(result.unmatchedPatternIndices, []);
  deepStrictEqual(result.unrepresentedPatternIndices, [1]);
});

test("accepts the exact included key set produced by a guided lesson", () => {
  const settings = new Settings();
  const lesson = new GuidedLesson(
    settings,
    loadKeyboard(Layout.EN_US),
    new FakePhoneticModel(["uno", "due", "tre"]),
    [],
  );
  const lessonKeys = lesson.update(makeKeyStatsMap(lesson.letters, []));
  const included = lessonKeys.findIncludedKeys();
  const excluded = lessonKeys.findExcludedKeys();
  ok(included.length >= 2 && excluded.length > 0);
  const first = String.fromCodePoint(included[0].letter.codePoint);
  const second = String.fromCodePoint(included[1].letter.codePoint);
  const locked = String.fromCodePoint(excluded[0].letter.codePoint);
  const result = generatePatternPractice({
    wordList: [first + second, first + locked],
    unlocked: unlockedCodePoints(lessonKeys),
    patterns: [
      { kind: "word-position", intended: first, position: "beginning" },
    ],
    wordCount: 3,
    minimumTargetFraction: 1,
    random: LCG(3),
  });
  strictEqual(result.status, "ready");
  if (result.status !== "ready") return;
  strictEqual(result.eligibleWordCount, 1);
  ok(result.words.every(({ word }) => word === first + second));
});

test("generates targeted words from keybr's English dictionary", () => {
  const wordList: string[] = JSON.parse(
    readFileSync(
      new URL(
        "../../../keybr-content-words/lib/data/words-en.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const dictionary = new Set(wordList);
  const allowed = new Set(
    [..."abcdefghijklmnopqrstuvwxyz"].map((char) => char.codePointAt(0)!),
  );
  const result = generatePatternPractice({
    wordList,
    unlocked: allowed,
    patterns: [
      { kind: "previous-character", intended: "i", previous: "l" },
      { kind: "following-character", intended: "a", following: "s" },
    ],
    wordCount: 100,
    minimumTargetFraction: 0.7,
    random: LCG(42),
  });
  strictEqual(result.status, "ready");
  if (result.status !== "ready") return;
  strictEqual(result.words.length, 100);
  ok(result.words.filter(({ matches }) => matches.length > 0).length >= 70);
  ok(
    result.words.every(
      ({ word }) =>
        dictionary.has(word) &&
        [...word].every((char) => allowed.has(char.codePointAt(0)!)),
    ),
  );
  deepStrictEqual(result.unrepresentedPatternIndices, []);
});

test("rejects invalid generation parameters", () => {
  const options = {
    wordList: ["la"],
    unlocked,
    patterns,
    wordCount: 1,
    minimumTargetFraction: 1,
    random: LCG(1),
  };
  for (const wordCount of [0, -1, 1.5, Infinity, NaN]) {
    throws(
      () => generatePatternPractice({ ...options, wordCount }),
      RangeError,
    );
  }
  for (const minimumTargetFraction of [0, -1, 1.1, Infinity, NaN]) {
    throws(
      () => generatePatternPractice({ ...options, minimumTargetFraction }),
      RangeError,
    );
  }
  throws(
    () => generatePatternPractice({ ...options, patterns: [] }),
    RangeError,
  );
});
