import { type WordList } from "@keybr/content";
import { type LessonKeys } from "@keybr/lesson";
import { randomSamples, type RNG } from "@keybr/rand";
import { type CodePoint } from "@keybr/unicode";
import {
  type ErrorPatternDefinition,
  matchesErrorPattern,
} from "./error-patterns.ts";

export type PatternPracticeWord = {
  readonly word: string;
  readonly matches: readonly {
    readonly patternIndex: number;
    readonly positions: readonly number[];
  }[];
};

export type PatternPracticeResult =
  | {
      readonly status: "ready";
      readonly words: readonly PatternPracticeWord[];
      readonly eligibleWordCount: number;
      readonly matchingWordCount: number;
      readonly unmatchedPatternIndices: readonly number[];
      readonly unrepresentedPatternIndices: readonly number[];
    }
  | {
      readonly status: "unavailable";
      readonly reason: "no-eligible-words" | "no-matching-words";
      readonly eligibleWordCount: number;
      readonly unmatchedPatternIndices: readonly number[];
    };

export function unlockedCodePoints(
  lessonKeys: LessonKeys,
): ReadonlySet<CodePoint> {
  return new Set(
    lessonKeys.findIncludedKeys().map(({ letter }) => letter.codePoint),
  );
}

/**
 * Generate a preview from supplied dictionary words and guided unlocked keys.
 * The caller supplies the target density; matching uses Unicode code-point offsets.
 */
export function generatePatternPractice({
  wordList,
  unlocked,
  patterns,
  wordCount,
  minimumTargetFraction,
  random,
}: {
  readonly wordList: WordList;
  readonly unlocked: ReadonlySet<CodePoint>;
  readonly patterns: readonly ErrorPatternDefinition[];
  readonly wordCount: number;
  readonly minimumTargetFraction: number;
  readonly random: RNG;
}): PatternPracticeResult {
  if (!Number.isSafeInteger(wordCount) || wordCount < 1) {
    throw new RangeError("wordCount must be a positive safe integer");
  }
  if (
    !Number.isFinite(minimumTargetFraction) ||
    minimumTargetFraction <= 0 ||
    minimumTargetFraction > 1
  ) {
    throw new RangeError(
      "minimumTargetFraction must be greater than zero and at most one",
    );
  }
  if (patterns.length === 0) {
    throw new RangeError("At least one pattern is required");
  }

  const allWords: PatternPracticeWord[] = [];
  const byPattern: PatternPracticeWord[][] = patterns.map(() => []);
  const fillers: PatternPracticeWord[] = [];
  for (const word of new Set(wordList)) {
    const characters = [...word];
    if (
      characters.length === 0 ||
      /\s/u.test(word) ||
      !characters.every((character) => unlocked.has(character.codePointAt(0)!))
    ) {
      continue;
    }
    const matches = patterns.flatMap((pattern, patternIndex) => {
      const positions = characters.flatMap((_, position) =>
        matchesErrorPattern(pattern, word, position) ? [position] : [],
      );
      return positions.length ? [{ patternIndex, positions }] : [];
    });
    const candidate = { word, matches };
    allWords.push(candidate);
    if (matches.length === 0) {
      fillers.push(candidate);
    } else {
      for (const { patternIndex } of matches) {
        byPattern[patternIndex].push(candidate);
      }
    }
  }
  const unmatchedPatternIndices = byPattern.flatMap((words, index) =>
    words.length === 0 ? [index] : [],
  );
  const eligibleWordCount = allWords.length;
  if (eligibleWordCount === 0) {
    return {
      status: "unavailable",
      reason: "no-eligible-words",
      eligibleWordCount,
      unmatchedPatternIndices,
    };
  }
  const pools = byPattern.filter((words) => words.length > 0);
  if (pools.length === 0) {
    return {
      status: "unavailable",
      reason: "no-matching-words",
      eligibleWordCount,
      unmatchedPatternIndices,
    };
  }

  const drawFrom = (pool: readonly PatternPracticeWord[]) => {
    let remaining: PatternPracticeWord[] = [];
    return () => {
      if (remaining.length === 0)
        remaining = randomSamples(pool, pool.length, random);
      return remaining.pop()!;
    };
  };
  const draws = pools.map(drawFrom);
  const drawFiller = fillers.length ? drawFrom(fillers) : null;
  const targetCount =
    drawFiller == null
      ? wordCount
      : Math.max(
          Math.ceil(wordCount * minimumTargetFraction),
          Math.min(wordCount, pools.length),
        );
  const selected: PatternPracticeWord[] = [];
  for (let i = 0; i < targetCount; i++) {
    selected.push(draws[i % draws.length]());
  }
  for (let i = targetCount; i < wordCount; i++) {
    selected.push(drawFiller!());
  }
  const represented = new Set(
    selected.flatMap(({ matches }) =>
      matches.map(({ patternIndex }) => patternIndex),
    ),
  );
  return {
    status: "ready",
    words: randomSamples(selected, selected.length, random),
    eligibleWordCount,
    matchingWordCount: eligibleWordCount - fillers.length,
    unmatchedPatternIndices,
    unrepresentedPatternIndices: patterns.flatMap((_, index) =>
      represented.has(index) ? [] : [index],
    ),
  };
}
