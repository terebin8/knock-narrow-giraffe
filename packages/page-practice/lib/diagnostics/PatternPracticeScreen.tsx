import { keyboardProps, KeyboardProvider, useKeyboard } from "@keybr/keyboard";
import { schedule } from "@keybr/lang";
import { GuidedLesson, type Lesson } from "@keybr/lesson";
import { LessonLoader } from "@keybr/lesson-loader";
import { Screen, usePageData } from "@keybr/pages-shared";
import { type Result, useResults } from "@keybr/result";
import { useSettings } from "@keybr/settings";
import {
  TextInput,
  toTextDisplaySettings,
  toTextInputSettings,
} from "@keybr/textinput";
import { emulateLayout } from "@keybr/textinput-events";
import { useSoundPlayer } from "@keybr/textinput-sounds";
import { TextArea } from "@keybr/textinput-ui";
import { type CodePoint } from "@keybr/unicode";
import { Button, type Focusable, Header, useView } from "@keybr/widget";
import { useEffect, useMemo, useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import {
  ContextualDataStorage,
  contextualUserKey,
} from "../practice/contextual-storage.ts";
import {
  type DiscoveredErrorPattern,
  discoverErrorPatterns,
} from "../practice/error-patterns.ts";
import {
  generatePatternPractice,
  type PatternPracticeResult,
  type PatternPracticeWord,
  unlockedCodePoints,
} from "../practice/pattern-practice.ts";
import { Progress } from "../practice/state/progress.ts";
import { views } from "../views.tsx";
import { PatternName } from "./PatternName.tsx";
import * as styles from "./PatternPracticeScreen.module.less";

type PatternRequest = {
  readonly userKey: string;
  readonly languageId: string;
  readonly layoutId: string;
  readonly lesson: Lesson;
  readonly results: readonly Result[];
};

type DataState =
  | { readonly request: PatternRequest | null; readonly status: "loading" }
  | { readonly request: PatternRequest; readonly status: "error" }
  | {
      readonly request: PatternRequest;
      readonly status: "ready";
      readonly patterns: readonly DiscoveredErrorPattern[];
      readonly wordList: readonly string[];
      readonly unlocked: ReadonlySet<CodePoint>;
    };

export function PatternPracticeScreen() {
  return (
    <KeyboardProvider>
      <LessonLoader>
        {(lesson) => <PatternPracticeLoader lesson={lesson} />}
      </LessonLoader>
    </KeyboardProvider>
  );
}

function PatternPracticeLoader({ lesson }: { readonly lesson: Lesson }) {
  const { user } = usePageData();
  const { settings } = useSettings();
  const { results } = useResults();
  const userKey = contextualUserKey(user?.id ?? null);
  const languageId = settings.get(keyboardProps.language);
  const layoutId = settings.get(keyboardProps.layout);
  const [state, setState] = useState<DataState>({
    request: null,
    status: "loading",
  });
  const isGuided = lesson instanceof GuidedLesson;
  const request = useMemo(
    () => ({
      userKey,
      languageId: languageId.id,
      layoutId: layoutId.id,
      lesson,
      results,
    }),
    [languageId.id, layoutId.id, lesson, results, userKey],
  );
  const isCurrent =
    state.request?.userKey === request.userKey &&
    state.request.languageId === request.languageId &&
    state.request.layoutId === request.layoutId &&
    state.request.lesson === request.lesson &&
    state.request.results === request.results;

  const { setView } = useView(views);
  const { formatMessage } = useIntl();

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    if (!(lesson instanceof GuidedLesson)) {
      return () => {
        active = false;
        controller.abort();
      };
    }

    const progress = new Progress(settings, lesson);
    Promise.all([
      new ContextualDataStorage(userKey).load(),
      schedule(progress.seedAsync(lesson.filter(results)), {
        signal: controller.signal,
      }),
    ])
      .then(([observations]) => {
        if (!active) return;
        const lessonKeys = lesson.update(progress.keyStatsMap);
        const patterns = discoverErrorPatterns(observations, {
          languageId: request.languageId,
          layoutId: request.layoutId,
        });
        setState({
          request,
          status: "ready",
          patterns,
          wordList: [...lesson.dictionary],
          unlocked: unlockedCodePoints(lessonKeys),
        });
      })
      .catch((error: unknown) => {
        if (active) {
          console.error("Could not prepare pattern-targeted practice", error);
          setState({ request, status: "error" });
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    isGuided,
    languageId,
    layoutId,
    lesson,
    request,
    results,
    settings,
    userKey,
  ]);

  const status = isCurrent ? state.status : "loading";
  return (
    <Screen>
      <Header level={1}>
        <FormattedMessage
          id="patternPractice.title"
          defaultMessage="Pattern-targeted practice"
        />
      </Header>
      <p>
        <FormattedMessage
          id="patternPractice.privacy"
          defaultMessage="This experimental session uses local guided history and the current guided lesson’s unlocked keys. Its typing results are not saved and do not change lesson progress."
        />
      </p>
      {!isGuided ? (
        <p role="alert">
          <FormattedMessage
            id="patternPractice.notGuided"
            defaultMessage="Targeted practice is available when the current lesson type is Guided."
          />
        </p>
      ) : status === "loading" ? (
        <p role="status">
          <FormattedMessage
            id="patternPractice.loading"
            defaultMessage="Preparing local patterns and unlocked words..."
          />
        </p>
      ) : status === "error" ? (
        <p role="alert">
          <FormattedMessage
            id="patternPractice.error"
            defaultMessage="Could not load local patterns or guided lesson progress."
          />
        </p>
      ) : (
        <PatternPracticeBuilder
          patterns={state.status === "ready" ? state.patterns : []}
          wordList={state.status === "ready" ? state.wordList : []}
          unlocked={state.status === "ready" ? state.unlocked : new Set()}
        />
      )}
      <Button
        label={formatMessage({
          id: "patternPractice.back",
          defaultMessage: "Back to error patterns",
        })}
        onClick={() => setView("patterns")}
      />
    </Screen>
  );
}

export function PatternPracticeBuilder({
  patterns,
  wordList,
  unlocked,
}: {
  readonly patterns: readonly DiscoveredErrorPattern[];
  readonly wordList: readonly string[];
  readonly unlocked: ReadonlySet<CodePoint>;
}) {
  const { formatMessage, formatNumber } = useIntl();
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(patterns.slice(0, 1).map(({ id }) => id)),
  );
  const [wordCount, setWordCount] = useState("20");
  const [targetFraction, setTargetFraction] = useState("70");
  const [result, setResult] = useState<PatternPracticeResult | null>(null);
  const [sessionKey, setSessionKey] = useState(0);
  const [typing, setTyping] = useState(false);
  const numericWordCount = Number(wordCount);
  const numericTargetFraction = Number(targetFraction);
  const valid =
    Number.isSafeInteger(numericWordCount) &&
    numericWordCount > 0 &&
    numericWordCount <= 100 &&
    Number.isFinite(numericTargetFraction) &&
    numericTargetFraction >= 1 &&
    numericTargetFraction <= 100;
  const selectedPatterns = patterns.filter(({ id }) => selectedIds.has(id));

  if (typing && result?.status === "ready") {
    return (
      <PatternTypingSession
        key={sessionKey}
        words={result.words}
        onBack={() => setTyping(false)}
      />
    );
  }

  return (
    <div>
      <p>
        <FormattedMessage
          id="patternPractice.alphabet"
          defaultMessage="Words are restricted to the {count} characters currently unlocked in Guided lessons."
          values={{ count: unlocked.size }}
        />
      </p>
      {patterns.length === 0 ? (
        <p role="status">
          <FormattedMessage
            id="patternPractice.noPatterns"
            defaultMessage="No error patterns are available for this language and keyboard layout."
          />
        </p>
      ) : (
        <>
          <fieldset className={styles.patterns}>
            <legend>
              <FormattedMessage
                id="patternPractice.choosePatterns"
                defaultMessage="Choose patterns to practice"
              />
            </legend>
            {patterns.map((pattern) => (
              <label className={styles.pattern} key={pattern.id}>
                <input
                  type="checkbox"
                  checked={selectedIds.has(pattern.id)}
                  onChange={() => {
                    setSelectedIds((previous) => {
                      const next = new Set(previous);
                      if (next.has(pattern.id)) next.delete(pattern.id);
                      else next.add(pattern.id);
                      return next;
                    });
                    setResult(null);
                  }}
                />
                <span>
                  <PatternName definition={pattern.definition} />
                  {" — "}
                  {pattern.errors}/{pattern.observations}
                  {" ("}
                  {formatNumber(pattern.errorRate, {
                    style: "percent",
                    maximumFractionDigits: 1,
                  })}
                  )
                  {pattern.reliability === "insufficient" && (
                    <>
                      {" · "}
                      <FormattedMessage
                        id="patterns.insufficient"
                        defaultMessage="Insufficient data"
                      />
                    </>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
          <div className={styles.controls}>
            <label>
              <FormattedMessage
                id="patternPractice.wordCount"
                defaultMessage="Words (1–100)"
              />
              <input
                type="number"
                min="1"
                max="100"
                step="1"
                value={wordCount}
                onChange={(event) => {
                  setWordCount(event.target.value);
                  setResult(null);
                }}
              />
            </label>
            <label>
              <FormattedMessage
                id="patternPractice.targetFraction"
                defaultMessage="Minimum targeted words (%)"
              />
              <input
                type="number"
                min="1"
                max="100"
                step="1"
                value={targetFraction}
                onChange={(event) => {
                  setTargetFraction(event.target.value);
                  setResult(null);
                }}
              />
            </label>
            <Button
              disabled={!valid || selectedPatterns.length === 0}
              label={formatMessage({
                id: "patternPractice.generate",
                defaultMessage: "Generate practice",
              })}
              onClick={() => {
                if (!valid || selectedPatterns.length === 0) return;
                setResult(
                  generatePatternPractice({
                    wordList,
                    unlocked,
                    patterns: selectedPatterns.map(
                      ({ definition }) => definition,
                    ),
                    wordCount: numericWordCount,
                    minimumTargetFraction: numericTargetFraction / 100,
                    random: Math.random,
                  }),
                );
              }}
            />
          </div>
          {!valid && (
            <p role="alert">
              <FormattedMessage
                id="patternPractice.invalid"
                defaultMessage="Enter 1–100 words and a target percentage from 1 to 100."
              />
            </p>
          )}
          {result?.status === "unavailable" && (
            <p role="status">
              {result.reason === "no-eligible-words" ? (
                <FormattedMessage
                  id="patternPractice.noWords"
                  defaultMessage="The current unlocked alphabet has no words in the dictionary."
                />
              ) : (
                <FormattedMessage
                  id="patternPractice.noMatches"
                  defaultMessage="No dictionary words match the selected patterns using only unlocked characters."
                />
              )}
            </p>
          )}
          {result?.status === "ready" && (
            <section
              aria-label={formatMessage({
                id: "patternPractice.preview",
                defaultMessage: "Generated practice",
              })}
            >
              <p role="status">
                <FormattedMessage
                  id="patternPractice.summary"
                  defaultMessage="Generated {count} words from {eligible} eligible dictionary words. {targets} words match selected patterns."
                  values={{
                    count: result.words.length,
                    eligible: result.eligibleWordCount,
                    targets: result.words.filter(
                      ({ matches }) => matches.length > 0,
                    ).length,
                  }}
                />
              </p>
              {result.unmatchedPatternIndices.length > 0 && (
                <p role="status">
                  <FormattedMessage
                    id="patternPractice.unmatched"
                    defaultMessage="No available dictionary words match {count} selected pattern(s)."
                    values={{ count: result.unmatchedPatternIndices.length }}
                  />
                </p>
              )}
              {result.unrepresentedPatternIndices.length > 0 && (
                <p role="status">
                  <FormattedMessage
                    id="patternPractice.unrepresented"
                    defaultMessage="{count} selected pattern(s) are not represented in this set; increase the word count to include more patterns."
                    values={{
                      count: result.unrepresentedPatternIndices.length,
                    }}
                  />
                </p>
              )}
              <ol className={styles.wordList}>
                {result.words.map((item, index) => (
                  <li key={`${item.word}-${index}`}>
                    <strong>{item.word}</strong>
                    {item.matches.length > 0 && (
                      <span>
                        {" — "}
                        {item.matches.map(({ patternIndex }, matchIndex) => (
                          <span key={patternIndex}>
                            {matchIndex > 0 ? ", " : ""}
                            <PatternName
                              definition={
                                selectedPatterns[patternIndex].definition
                              }
                            />
                          </span>
                        ))}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
              <Button
                label={formatMessage({
                  id: "patternPractice.start",
                  defaultMessage: "Start typing this set",
                })}
                onClick={() => {
                  setSessionKey((key) => key + 1);
                  setTyping(true);
                }}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function PatternTypingSession({
  words,
  onBack,
}: {
  readonly words: readonly PatternPracticeWord[];
  readonly onBack: () => void;
}) {
  const { settings } = useSettings();
  const keyboard = useKeyboard();
  const player = useSoundPlayer();
  const focusRef = useRef<Focusable>(null);
  const text = useMemo(() => words.map(({ word }) => word).join(" "), [words]);
  const inputSettings = useMemo(
    () => toTextInputSettings(settings),
    [settings],
  );
  const displaySettings = useMemo(
    () => toTextDisplaySettings(settings),
    [settings],
  );
  const input = useMemo(
    () => new TextInput(text, inputSettings),
    [inputSettings, text],
  );
  const [, setRevision] = useState(0);
  const [complete, setComplete] = useState(false);
  const { formatMessage } = useIntl();
  const inputListener = useMemo(
    () =>
      emulateLayout(settings, keyboard, {
        onKeyDown: () => {},
        onKeyUp: () => {},
        onInput: (event) => {
          if (input.completed) return;
          player(input.onInput(event));
          if (input.completed) setComplete(true);
          setRevision((value) => value + 1);
        },
      }),
    [input, keyboard, player, settings],
  );
  const handleKeyDown = inputListener.onKeyDown;
  const handleKeyUp = inputListener.onKeyUp;
  const handleInput = inputListener.onInput;

  if (complete) {
    const errorCount = input.steps.filter(({ typo }) => typo).length;
    return (
      <section>
        <Header level={2}>
          <FormattedMessage
            id="patternPractice.complete"
            defaultMessage="Practice set complete"
          />
        </Header>
        <p>
          <FormattedMessage
            id="patternPractice.errors"
            defaultMessage="Mistyped or skipped character positions: {count}."
            values={{ count: errorCount }}
          />
        </p>
        <p>
          <FormattedMessage
            id="patternPractice.notSaved"
            defaultMessage="This experimental session was not saved and did not change your regular lesson statistics."
          />
        </p>
        <Button
          label={formatMessage({
            id: "patternPractice.backToSet",
            defaultMessage: "Back to generated set",
          })}
          onClick={onBack}
        />
      </section>
    );
  }

  return (
    <section>
      <Header level={2}>
        <FormattedMessage
          id="patternPractice.typeTitle"
          defaultMessage="Type the generated words"
        />
      </Header>
      <div className={styles.typing}>
        <TextArea
          focusRef={focusRef}
          settings={displaySettings}
          lines={input.lines}
          wrap={true}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onInput={handleInput}
        />
      </div>
      <p>
        <FormattedMessage
          id="patternPractice.progress"
          defaultMessage="{done} of {total} characters"
          values={{ done: input.pos, total: input.length }}
        />
      </p>
      <Button
        label={formatMessage({
          id: "patternPractice.cancel",
          defaultMessage: "Return to generated set",
        })}
        onClick={onBack}
      />
    </section>
  );
}
