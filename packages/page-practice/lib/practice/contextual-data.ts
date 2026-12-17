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

function isWhitespace(codePoint: number): boolean {
  return /\s/u.test(String.fromCodePoint(codePoint));
}
