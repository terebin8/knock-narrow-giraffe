import { filterText } from "@keybr/keyboard";
import { Feedback, type TextInput } from "@keybr/textinput";
import { type IInputEvent } from "@keybr/textinput-events";

export type ContextualErrorType =
  | "correct"
  | "substitution"
  | "omission"
  | "duplication"
  | "transposition"
  | "other";

export type ContextualObservation = {
  readonly version: 1;
  readonly sessionId: string;
  readonly source: "guided" | "error-training";
  readonly timeStamp: number;
  readonly inputTimeStamp: number;
  readonly layoutId: string;
  readonly languageId: string;
  readonly inputType: IInputEvent["inputType"];
  readonly feedback: Feedback;
  readonly textPosition: number;
  readonly nextTextPosition: number;
  readonly word: string;
  readonly position: number;
  readonly intended: string;
  readonly actual: string | null;
  readonly errorType: ContextualErrorType;
  readonly previous: string | null;
  readonly following: string | null;
  readonly timeToType: number;
  readonly acceptedSteps: readonly {
    readonly position: number;
    readonly codePoint: number;
    readonly timeStamp: number;
    readonly timeToType: number;
    readonly typo: boolean;
  }[];
};

export function collectContextualObservation({
  input,
  event,
  beforePosition,
  feedback,
  sessionId,
  layoutId,
  languageId,
  timeStamp,
}: {
  readonly input: TextInput;
  readonly event: IInputEvent;
  readonly beforePosition: number;
  readonly feedback: Feedback;
  readonly sessionId: string;
  readonly layoutId: string;
  readonly languageId: string;
  readonly timeStamp: number;
}): ContextualObservation {
  const afterPosition = input.pos;
  const intended = input.at(beforePosition).codePoint;
  const actual =
    event.inputType === "appendLineBreak"
      ? 0x20
      : event.inputType === "appendChar"
        ? event.codePoint
        : null;
  const characters = [];
  let start = beforePosition;
  let end = beforePosition;
  if (!isWhitespace(intended)) {
    while (start > 0 && !isWhitespace(input.at(start - 1).codePoint)) {
      start -= 1;
    }
    end = start;
    while (end < input.length && !isWhitespace(input.at(end).codePoint)) {
      characters.push(String.fromCodePoint(input.at(end).codePoint));
      end += 1;
    }
  }
  const position = beforePosition - start;
  const acceptedSteps = input.steps
    .slice(beforePosition, afterPosition)
    .map((step, index) => ({ ...step, position: beforePosition + index }));
  const correct =
    actual != null &&
    afterPosition === beforePosition + 1 &&
    feedback === Feedback.Succeeded &&
    (intended === actual || filterText.normalize(intended) === actual);

  return {
    version: 1,
    sessionId,
    source: "guided",
    timeStamp,
    inputTimeStamp: event.timeStamp,
    layoutId,
    languageId,
    inputType: event.inputType,
    feedback,
    textPosition: beforePosition,
    nextTextPosition: afterPosition,
    word: characters.join(""),
    position,
    intended: String.fromCodePoint(intended),
    actual: actual == null ? null : String.fromCodePoint(actual),
    errorType: correct ? "correct" : "other",
    previous: characters[position - 1] ?? null,
    following: characters[position + 1] ?? null,
    timeToType: event.timeToType,
    acceptedSteps,
  };
}

/**
 * Classify only errors supported by the completed input sequence. An incorrect
 * key alone cannot distinguish a substitution from an omission or transpose.
 */
export function classifyContextualObservations(
  observations: readonly ContextualObservation[],
  { stopOnError }: { readonly stopOnError: boolean },
): ContextualObservation[] {
  const result = observations.map((observation) => ({ ...observation }));
  for (let i = 0; i < result.length; i++) {
    const observation = result[i];
    if (
      (observation.inputType !== "appendChar" &&
        observation.inputType !== "appendLineBreak") ||
      observation.errorType !== "other" ||
      observation.actual == null
    ) {
      continue;
    }

    if (
      observation.actual === " " &&
      observation.intended !== " " &&
      observation.feedback === Feedback.Recovered &&
      observation.acceptedSteps[0]?.typo
    ) {
      result[i] = { ...observation, errorType: "omission" };
      continue;
    }

    const second = result[i + 1];
    const firstDelete = result[i + 2];
    const secondDelete = result[i + 3];
    const firstCorrection = result[i + 4];
    const secondCorrection = result[i + 5];
    if (
      !stopOnError &&
      observation.actual === observation.following &&
      observation.actual !== observation.intended &&
      observation.nextTextPosition === observation.textPosition &&
      second?.inputType === "appendChar" &&
      second.actual === observation.intended &&
      second.textPosition === observation.textPosition &&
      second.nextTextPosition === observation.textPosition &&
      firstDelete?.inputType === "clearChar" &&
      secondDelete?.inputType === "clearChar" &&
      firstDelete.textPosition === observation.textPosition &&
      secondDelete.textPosition === observation.textPosition &&
      firstCorrection?.actual === observation.intended &&
      firstCorrection.textPosition === observation.textPosition &&
      firstCorrection.nextTextPosition === observation.textPosition + 1 &&
      secondCorrection?.actual === observation.following &&
      secondCorrection.textPosition === observation.textPosition + 1 &&
      secondCorrection.nextTextPosition === observation.textPosition + 2
    ) {
      result[i] = { ...observation, errorType: "transposition" };
      continue;
    }

    if (observation.nextTextPosition === observation.textPosition) {
      const attempts: ContextualObservation[] = [];
      for (let j = i; j < Math.min(result.length, i + 4); j++) {
        const attempt = result[j];
        if (
          attempt.inputType !== "appendChar" ||
          attempt.textPosition !== observation.textPosition ||
          attempt.actual == null
        ) {
          break;
        }
        attempts.push(attempt);
        if (attempt.nextTextPosition !== observation.textPosition) {
          const steps = attempt.acceptedSteps;
          if (steps.length >= 4 && steps[0].typo) {
            const recovered = steps
              .slice(1)
              .map(({ codePoint }) => String.fromCodePoint(codePoint));
            const actual = attempts.map((entry) => entry.actual);
            if (
              actual.length === recovered.length &&
              actual.every((character, index) => character === recovered[index])
            ) {
              result[i] = { ...observation, errorType: "omission" };
            } else if (
              actual.length === recovered.length + 1 &&
              actual
                .slice(1)
                .every((character, index) => character === recovered[index]) &&
              observation.actual !== observation.previous &&
              observation.actual !== observation.following
            ) {
              result[i] = { ...observation, errorType: "substitution" };
            }
          }
          break;
        }
      }
      if (result[i].errorType !== "other") {
        continue;
      }
    }

    if (
      observation.textPosition !== observation.nextTextPosition ||
      observation.inputType !== "appendChar" ||
      observation.actual === observation.intended ||
      observation.actual === observation.following
    ) {
      continue;
    }
    let next = i + 1;
    let deleted = false;
    if (
      result[next]?.inputType === "clearChar" &&
      result[next].textPosition === observation.textPosition
    ) {
      deleted = true;
      next++;
    }
    const correction = result[next];
    if (
      correction?.textPosition !== observation.textPosition ||
      correction.nextTextPosition !== observation.textPosition + 1 ||
      correction.actual !== observation.intended ||
      !correction.acceptedSteps[0]?.typo
    ) {
      continue;
    }
    if (observation.actual === observation.previous) {
      const previous = result[i - 1];
      if (
        !stopOnError &&
        deleted &&
        previous?.actual === observation.actual &&
        previous.nextTextPosition === observation.textPosition &&
        previous.textPosition + 1 === previous.nextTextPosition
      ) {
        result[i] = { ...observation, errorType: "duplication" };
      }
    } else {
      result[i] = { ...observation, errorType: "substitution" };
    }
  }
  return result;
}

function isWhitespace(codePoint: number): boolean {
  return /\s/u.test(String.fromCodePoint(codePoint));
}
