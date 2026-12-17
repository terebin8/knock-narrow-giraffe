import { keyboardProps, type KeyId } from "@keybr/keyboard";
import {
  type DailyGoal,
  GuidedLesson,
  Lesson,
  type LessonKeys,
  lessonProps,
} from "@keybr/lesson";
import {
  type KeyStatsMap,
  Result,
  type StreakList,
  type SummaryStats,
} from "@keybr/result";
import { type Settings } from "@keybr/settings";
import {
  type Feedback,
  type LineList,
  makeStats,
  type StyledText,
  type TextDisplaySettings,
  TextInput,
  type TextInputSettings,
  toTextDisplaySettings,
  toTextInputSettings,
} from "@keybr/textinput";
import { type IInputEvent } from "@keybr/textinput-events";
import { type CodePoint } from "@keybr/unicode";
import {
  classifyContextualObservations,
  collectContextualObservation,
  type ContextualObservation,
} from "../contextual-data.ts";
import { type LastLesson } from "./last-lesson.ts";
import { type Progress } from "./progress.ts";

export class LessonState {
  readonly #onResult: (
    result: Result,
    textInput: TextInput,
    observations: readonly ContextualObservation[],
  ) => void;
  readonly settings: Settings;
  readonly lesson: Lesson;
  readonly textInputSettings: TextInputSettings;
  readonly textDisplaySettings: TextDisplaySettings;
  readonly keyStatsMap: KeyStatsMap;
  readonly summaryStats: SummaryStats;
  readonly streakList: StreakList;
  readonly dailyGoal: DailyGoal;
  readonly lessonKeys: LessonKeys;
  readonly #contextualSessionId: string | null;
  readonly #contextualObservations: ContextualObservation[] = [];

  lastLesson: LastLesson | null = null;

  textInput!: TextInput; // Mutable.
  lines!: LineList; // Mutable.
  suffix!: readonly CodePoint[]; // Mutable.
  depressedKeys: readonly KeyId[] = []; // Mutable.

  constructor(
    progress: Progress,
    onResult: (
      result: Result,
      textInput: TextInput,
      observations: readonly ContextualObservation[],
    ) => void,
  ) {
    this.#onResult = onResult;
    this.settings = progress.settings;
    this.lesson = progress.lesson;
    const collectContextualData =
      this.lesson instanceof GuidedLesson &&
      this.settings.get(lessonProps.guided.collectContextualData);
    this.#contextualSessionId = collectContextualData
      ? [...crypto.getRandomValues(new Uint32Array(4))]
          .map((value) => value.toString(16).padStart(8, "0"))
          .join("")
      : null;
    this.textInputSettings = toTextInputSettings(this.settings);
    this.textDisplaySettings = toTextDisplaySettings(this.settings);
    this.keyStatsMap = progress.keyStatsMap.copy();
    this.summaryStats = progress.summaryStats.copy();
    this.streakList = progress.streakList.copy();
    this.dailyGoal = progress.dailyGoal.copy();
    this.lessonKeys = this.lesson.update(this.keyStatsMap);
    this.#reset(this.lesson.generate(this.lessonKeys, Lesson.rng));
  }

  resetLesson() {
    this.#reset(this.textInput.text);
  }

  skipLesson() {
    this.#reset(this.lesson.generate(this.lessonKeys, Lesson.rng));
  }

  onInput(event: IInputEvent): Feedback {
    const beforePosition = this.textInput.pos;
    const feedback = this.textInput.onInput(event);
    if (this.#contextualSessionId != null) {
      this.#contextualObservations.push(
        collectContextualObservation({
          input: this.textInput,
          event,
          beforePosition,
          feedback,
          sessionId: this.#contextualSessionId,
          layoutId: this.settings.get(keyboardProps.layout).id,
          languageId: this.settings.get(keyboardProps.language).id,
          timeStamp: Date.now(),
        }),
      );
    }
    this.lines = this.textInput.lines;
    this.suffix = this.textInput.remaining.map(({ codePoint }) => codePoint);
    if (this.textInput.completed) {
      this.#onResult(
        this.#makeResult(),
        this.textInput,
        classifyContextualObservations(this.#contextualObservations, {
          stopOnError: this.textInput.stopOnError,
        }),
      );
    }
    return feedback;
  }

  #reset(fragment: StyledText) {
    this.#contextualObservations.length = 0;
    this.textInput = new TextInput(fragment, this.textInputSettings);
    this.lines = this.textInput.lines;
    this.suffix = this.textInput.remaining.map(({ codePoint }) => codePoint);
  }

  #makeResult(timeStamp = Date.now()) {
    return Result.fromStats(
      this.settings.get(keyboardProps.layout),
      this.settings.get(lessonProps.type).textType,
      timeStamp,
      makeStats(this.textInput.steps),
    );
  }
}
