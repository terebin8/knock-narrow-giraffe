import {
  keyboardProps,
  KeyboardProvider,
  type KeyId,
  useKeyboard,
} from "@keybr/keyboard";
import { schedule } from "@keybr/lang";
import {
  GuidedLesson,
  type Lesson,
  lessonProps,
  LessonType,
} from "@keybr/lesson";
import { LessonLoader } from "@keybr/lesson-loader";
import { Screen, usePageData } from "@keybr/pages-shared";
import { type Result, useResults } from "@keybr/result";
import { SettingsContext, useSettings } from "@keybr/settings";
import {
  makeStats,
  TextInput,
  toTextDisplaySettings,
  toTextInputSettings,
} from "@keybr/textinput";
import {
  addKey,
  deleteKey,
  emulateLayout,
  ModifierState,
} from "@keybr/textinput-events";
import { useSoundPlayer } from "@keybr/textinput-sounds";
import { TextArea } from "@keybr/textinput-ui";
import { type CodePoint } from "@keybr/unicode";
import { Button, type Focusable, Header, useView } from "@keybr/widget";
import { useEffect, useMemo, useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import {
  collectContextualObservation,
  type ContextualObservation,
} from "../practice/contextual-data.ts";
import {
  ContextualDataStorage,
  contextualUserKey,
} from "../practice/contextual-storage.ts";
import {
  type DiscoveredErrorPattern,
  discoverErrorPatterns,
  matchesErrorPattern,
} from "../practice/error-patterns.ts";
import { resolveCharacterOutcomes } from "../practice/error-prediction.ts";
import { KeyboardPresenter } from "../practice/KeyboardPresenter.tsx";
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
  const { settings, updateSettings } = useSettings();
  const guidedSettings = useMemo(
    () => settings.set(lessonProps.type, LessonType.GUIDED),
    [settings],
  );
  return (
    <SettingsContext.Provider
      value={{ settings: guidedSettings, updateSettings }}
    >
      <KeyboardProvider>
        <LessonLoader>
          {(lesson) => <PatternPracticeLoader lesson={lesson} />}
        </LessonLoader>
      </KeyboardProvider>
    </SettingsContext.Provider>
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
      <p>
        <FormattedMessage
          id="patternPractice.settingsDraft"
          defaultMessage="Changes in settings apply to this session but are saved only when you select Done."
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
          id: "patternPractice.details",
          defaultMessage: "View detailed error patterns",
        })}
        onClick={() => setView("patterns")}
      />
      <Button
        label={formatMessage({
          id: "patternPractice.backToPractice",
          defaultMessage: "Back to regular practice",
        })}
        onClick={() => setView("practice")}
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
  const sortedPatterns = useMemo(
    () =>
      [...patterns].sort(
        (a, b) =>
          b.errorRate - a.errorRate ||
          b.score - a.score ||
          a.id.localeCompare(b.id),
      ),
    [patterns],
  );
  const sufficient = sortedPatterns.filter(
    ({ reliability }) => reliability === "exploratory",
  );
  const insufficient = sortedPatterns.filter(
    ({ reliability }) => reliability === "insufficient",
  );
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(sufficient.slice(0, 1).map(({ id }) => id)),
  );
  const [includeInsufficient, setIncludeInsufficient] = useState(false);
  const [threshold, setThreshold] = useState("20");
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
  const availablePatterns = includeInsufficient
    ? [...sufficient, ...insufficient]
    : sufficient;
  const selectedPatterns = sortedPatterns.filter(({ id }) =>
    selectedIds.has(id),
  );
  const validThreshold =
    threshold.trim() !== "" &&
    Number.isFinite(Number(threshold)) &&
    Number(threshold) >= 0 &&
    Number(threshold) <= 100;
  const selectPatterns = (chosen: readonly DiscoveredErrorPattern[]) => {
    setSelectedIds(new Set(chosen.map(({ id }) => id)));
    setResult(null);
  };
  const generateSet = (start: boolean) => {
    if (!valid || selectedPatterns.length === 0) return;
    const generated = generatePatternPractice({
      wordList,
      unlocked,
      patterns: selectedPatterns.map(({ definition }) => definition),
      wordCount: numericWordCount,
      minimumTargetFraction: numericTargetFraction / 100,
      random: Math.random,
    });
    setResult(generated);
    if (
      start &&
      generated.status === "ready" &&
      generated.unrepresentedPatternIndices.length === 0
    ) {
      setSessionKey((key) => key + 1);
      setTyping(true);
    }
  };

  if (typing && result?.status === "ready") {
    return (
      <PatternTypingSession
        key={sessionKey}
        words={result.words}
        patterns={selectedPatterns}
        generate={() =>
          generatePatternPractice({
            wordList,
            unlocked,
            patterns: selectedPatterns.map(({ definition }) => definition),
            wordCount: numericWordCount,
            minimumTargetFraction: numericTargetFraction / 100,
            random: Math.random,
          })
        }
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
          <div className={styles.controls}>
            <Button
              disabled={!valid || selectedPatterns.length === 0}
              label={formatMessage({
                id: "patternPractice.startDirect",
                defaultMessage: "Start pattern practice",
              })}
              onClick={() => generateSet(true)}
            />
          </div>
          <p>
            <FormattedMessage
              id="patternPractice.order"
              defaultMessage="Within each data-sufficiency group, patterns are ordered by observed error rate, highest first. “Exploratory” is a sample-size label, not proof of a reliable pattern."
            />
          </p>
          <div className={styles.controls}>
            <Button
              label={formatMessage({
                id: "patternPractice.selectAll",
                defaultMessage: "Select all shown",
              })}
              onClick={() => selectPatterns(availablePatterns)}
            />
            <Button
              label={formatMessage({
                id: "patternPractice.topFive",
                defaultMessage: "Select top 5",
              })}
              onClick={() => selectPatterns(availablePatterns.slice(0, 5))}
            />
            <Button
              label={formatMessage({
                id: "patternPractice.topTen",
                defaultMessage: "Select top 10",
              })}
              onClick={() => selectPatterns(availablePatterns.slice(0, 10))}
            />
            <Button
              label={formatMessage({
                id: "patternPractice.selectSufficient",
                defaultMessage: "Select exploratory patterns",
              })}
              onClick={() => selectPatterns(sufficient)}
            />
            <label>
              <FormattedMessage
                id="patternPractice.threshold"
                defaultMessage="Minimum observed error rate (%)"
              />
              <input
                type="number"
                min="0"
                max="100"
                step="any"
                value={threshold}
                onChange={(event) => setThreshold(event.target.value)}
              />
            </label>
            <Button
              disabled={!validThreshold}
              label={formatMessage({
                id: "patternPractice.selectThreshold",
                defaultMessage: "Select at or above threshold",
              })}
              onClick={() =>
                selectPatterns(
                  availablePatterns.filter(
                    ({ errorRate }) => errorRate >= Number(threshold) / 100,
                  ),
                )
              }
            />
          </div>
          {!validThreshold && (
            <p role="alert">
              <FormattedMessage
                id="patternPractice.invalidThreshold"
                defaultMessage="Enter an error rate from 0 to 100."
              />
            </p>
          )}
          <label>
            <input
              type="checkbox"
              checked={includeInsufficient}
              onChange={(event) => {
                const checked = event.target.checked;
                setIncludeInsufficient(checked);
                if (!checked)
                  selectPatterns(
                    sufficient.filter(({ id }) => selectedIds.has(id)),
                  );
              }}
            />{" "}
            <FormattedMessage
              id="patternPractice.includeInsufficient"
              defaultMessage="Show patterns with insufficient data ({count})"
              values={{ count: insufficient.length }}
            />
          </label>
          <fieldset className={styles.patterns}>
            <legend>
              <FormattedMessage
                id="patternPractice.choosePatterns"
                defaultMessage="Choose patterns to practice"
              />
            </legend>
            <strong>
              <FormattedMessage
                id="patternPractice.exploratoryHeading"
                defaultMessage="Exploratory patterns"
              />
            </strong>
            {[...sufficient, ...(includeInsufficient ? insufficient : [])].map(
              (pattern, index) => (
                <span key={pattern.id}>
                  {includeInsufficient && index === sufficient.length && (
                    <strong>
                      <FormattedMessage
                        id="patternPractice.insufficientHeading"
                        defaultMessage="Insufficient data"
                      />
                    </strong>
                  )}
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
                </span>
              ),
            )}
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
              onClick={() => generateSet(false)}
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
  patterns,
  generate,
  onBack,
}: {
  readonly words: readonly PatternPracticeWord[];
  readonly patterns: readonly DiscoveredErrorPattern[];
  readonly generate: () => PatternPracticeResult;
  readonly onBack: () => void;
}) {
  const { settings } = useSettings();
  const keyboard = useKeyboard();
  const player = useSoundPlayer();
  const focusRef = useRef<Focusable>(null);
  const inputSettings = useMemo(
    () => toTextInputSettings(settings),
    [settings],
  );
  const displaySettings = useMemo(
    () => toTextDisplaySettings(settings),
    [settings],
  );
  const [session, setSession] = useState(() => ({
    input: new TextInput(
      words.map(({ word }) => word).join(" "),
      inputSettings,
    ),
    observations: [] as ContextualObservation[],
    completed: 0,
    summaries: patterns.map(() => ({
      first: null as PatternCounts | null,
      latest: null as PatternCounts | null,
    })),
    latestStats: null as ReturnType<typeof makeStats> | null,
  }));
  const input = session.input;
  const [, setRevision] = useState(0);
  const [failure, setFailure] = useState(false);
  const [focused, setFocused] = useState(false);
  const [depressedKeys, setDepressedKeys] = useState<readonly KeyId[]>([]);
  const { formatMessage } = useIntl();
  const inputListener = useMemo(
    () =>
      emulateLayout(settings, keyboard, {
        onKeyDown: (event) =>
          setDepressedKeys((keys) => addKey(keys, event.code)),
        onKeyUp: (event) =>
          setDepressedKeys((keys) => deleteKey(keys, event.code)),
        onInput: (event) => {
          if (input.completed) return;
          const beforePosition = input.pos;
          const feedback = input.onInput(event);
          session.observations.push(
            collectContextualObservation({
              input,
              event,
              beforePosition,
              feedback,
              sessionId: "current-practice-set",
              layoutId: settings.get(keyboardProps.layout).id,
              languageId: settings.get(keyboardProps.language).id,
              timeStamp: event.timeStamp,
            }),
          );
          player(feedback);
          if (input.completed) {
            const counts = countPatternOutcomes(session.observations, patterns);
            const summaries = session.summaries.map((summary, index) => {
              const latest = counts[index];
              return latest.observations
                ? { first: summary.first ?? latest, latest }
                : summary;
            });
            const next = generate();
            if (next.status !== "ready") {
              setSession({
                ...session,
                completed: session.completed + 1,
                summaries,
                latestStats: makeStats(input.steps),
              });
              setFailure(true);
            } else {
              setSession({
                input: new TextInput(
                  next.words.map(({ word }) => word).join(" "),
                  inputSettings,
                ),
                observations: [],
                completed: session.completed + 1,
                summaries,
                latestStats: makeStats(input.steps),
              });
            }
          }
          setRevision((value) => value + 1);
        },
      }),
    [
      generate,
      input,
      inputSettings,
      keyboard,
      patterns,
      player,
      session,
      settings,
    ],
  );
  const handleKeyDown = inputListener.onKeyDown;
  const handleKeyUp = inputListener.onKeyUp;
  const handleInput = inputListener.onInput;

  return (
    <section>
      <Header level={2}>
        <FormattedMessage
          id="patternPractice.typeTitle"
          defaultMessage="Type the generated words"
        />
      </Header>
      <div
        className={styles.metrics}
        aria-label={formatMessage({
          id: "patternPractice.metrics",
          defaultMessage: "Session metrics",
        })}
      >
        <p>
          <FormattedMessage
            id="patternPractice.completedSets"
            defaultMessage="Sets completed: {count}"
            values={{ count: session.completed }}
          />
        </p>
        <p>
          <FormattedMessage
            id="patternPractice.latestAccuracy"
            defaultMessage="Last set accuracy: {value}"
            values={{
              value:
                session.latestStats && session.latestStats.length
                  ? formatMessage(
                      {
                        id: "patternPractice.percent",
                        defaultMessage: "{value}%",
                      },
                      { value: Math.round(session.latestStats.accuracy * 100) },
                    )
                  : "—",
            }}
          />
        </p>
        <p>
          <FormattedMessage
            id="patternPractice.latestSpeed"
            defaultMessage="Last set speed: {value} WPM"
            values={{
              value:
                session.latestStats && session.latestStats.time
                  ? Math.round(session.latestStats.speed / 5)
                  : "—",
            }}
          />
        </p>
      </div>
      <details>
        <summary>
          <FormattedMessage
            id="patternPractice.patternProgress"
            defaultMessage="Pattern progress in this session"
          />
        </summary>
        <p>
          <FormattedMessage
            id="patternPractice.progressHelp"
            defaultMessage="First and latest completed sets containing each pattern; counts may be small and differences do not prove improvement. Nothing is saved."
          />
        </p>
        <table className={styles.progressTable}>
          <thead>
            <tr>
              <th scope="col">
                <FormattedMessage
                  id="patterns.pattern"
                  defaultMessage="Pattern"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="patternPractice.firstSet"
                  defaultMessage="First set"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="patternPractice.lastSet"
                  defaultMessage="Latest set"
                />
              </th>
            </tr>
          </thead>
          <tbody>
            {patterns.map((pattern, index) => (
              <tr key={pattern.id}>
                <th scope="row">
                  <PatternName definition={pattern.definition} />
                </th>
                <td>
                  <PatternCount count={session.summaries[index].first} />
                </td>
                <td>
                  <PatternCount count={session.summaries[index].latest} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {failure && (
        <p role="alert">
          <FormattedMessage
            id="patternPractice.nextError"
            defaultMessage="Could not generate the next set. Return to the generated set and try again."
          />
        </p>
      )}
      <div className={styles.typing}>
        <TextArea
          focusRef={focusRef}
          settings={displaySettings}
          lines={input.lines}
          wrap={true}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setDepressedKeys([]);
          }}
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
      <div className={styles.keyboard}>
        <KeyboardPresenter
          focus={focused}
          depressedKeys={depressedKeys}
          toggledKeys={ModifierState.modifiers}
          suffix={input.remaining.map(({ codePoint }) => codePoint)}
          lastLesson={null}
        />
      </div>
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

type PatternCounts = { readonly observations: number; readonly errors: number };

function countPatternOutcomes(
  observations: readonly ContextualObservation[],
  patterns: readonly DiscoveredErrorPattern[],
): PatternCounts[] {
  const counts = patterns.map(() => ({ observations: 0, errors: 0 }));
  for (const outcome of resolveCharacterOutcomes(observations)) {
    if (outcome.word == null || outcome.position == null) continue;
    patterns.forEach((pattern, index) => {
      if (
        matchesErrorPattern(
          pattern.definition,
          outcome.word!,
          outcome.position!,
        )
      ) {
        counts[index].observations++;
        counts[index].errors += Number(outcome.errorType != null);
      }
    });
  }
  return counts;
}

function PatternCount({ count }: { readonly count: PatternCounts | null }) {
  const { formatNumber } = useIntl();
  return count == null ? (
    "—"
  ) : (
    <FormattedMessage
      id="patternPractice.sessionCount"
      defaultMessage="{errors} / {total} errors ({rate})"
      values={{
        errors: count.errors,
        total: count.observations,
        rate: formatNumber(count.errors / count.observations, {
          style: "percent",
          maximumFractionDigits: 1,
        }),
      }}
    />
  );
}
