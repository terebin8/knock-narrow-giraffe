import { FormattedMessage } from "react-intl";
import { type ErrorPatternDefinition } from "../practice/error-patterns.ts";

export function PatternName({
  definition,
}: {
  readonly definition: ErrorPatternDefinition;
}) {
  switch (definition.kind) {
    case "previous-character":
      return (
        <FormattedMessage
          id="patterns.after"
          defaultMessage="“{intended}” after “{previous}”"
          values={{
            intended: definition.intended,
            previous: definition.previous,
          }}
        />
      );
    case "following-character":
      return (
        <FormattedMessage
          id="patterns.before"
          defaultMessage="“{intended}” before “{following}”"
          values={{
            intended: definition.intended,
            following: definition.following,
          }}
        />
      );
    case "word-position":
      switch (definition.position) {
        case "beginning":
          return (
            <FormattedMessage
              id="patterns.beginning"
              defaultMessage="“{intended}” at the beginning of a word"
              values={{ intended: definition.intended }}
            />
          );
        case "middle":
          return (
            <FormattedMessage
              id="patterns.middle"
              defaultMessage="“{intended}” in the middle of a word"
              values={{ intended: definition.intended }}
            />
          );
        case "end":
          return (
            <FormattedMessage
              id="patterns.end"
              defaultMessage="“{intended}” at the end of a word"
              values={{ intended: definition.intended }}
            />
          );
      }
  }
}
