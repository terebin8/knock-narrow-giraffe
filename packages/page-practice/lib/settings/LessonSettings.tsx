import {
  type BooksLesson,
  type CodeLesson,
  type CustomTextLesson,
  type GuidedLesson,
  type Lesson,
  lessonProps,
  LessonType,
  type NumbersLesson,
  type WordListLesson,
} from "@keybr/lesson";
import { LessonLoader } from "@keybr/lesson-loader";
import { type Settings, useSettings } from "@keybr/settings";
import { Tab, TabList } from "@keybr/widget";
import { type ReactNode } from "react";
import { useIntl } from "react-intl";
import { PatternPracticeScreen } from "../diagnostics/PatternPracticeScreen.tsx";
import { BooksLessonSettings } from "./lesson/BooksLessonSettings.tsx";
import { CodeLessonSettings } from "./lesson/CodeLessonSettings.tsx";
import { CustomTextLessonSettings } from "./lesson/CustomTextLessonSettings.tsx";
import { DailyGoalSettings } from "./lesson/DailyGoalSettings.tsx";
import { GuidedLessonSettings } from "./lesson/GuidedLessonSettings.tsx";
import { LessonPreview } from "./lesson/LessonPreview.tsx";
import { NumbersLessonSettings } from "./lesson/NumbersLessonSettings.tsx";
import { WordListLessonSettings } from "./lesson/WordListLessonSettings.tsx";

export function LessonSettings({
  patternPractice,
  onPatternPracticeChange,
}: {
  readonly patternPractice: boolean;
  readonly onPatternPracticeChange: (enabled: boolean) => void;
}): ReactNode {
  const { formatMessage } = useIntl();
  const { settings, updateSettings } = useSettings();
  return (
    <>
      <TabList
        selectedIndex={
          patternPractice
            ? LessonType.ALL.size
            : LessonType.ALL.indexOf(settings.get(lessonProps.type))
        }
        onSelect={(index) => {
          if (index === LessonType.ALL.size) {
            onPatternPracticeChange(true);
            return;
          }
          onPatternPracticeChange(false);
          updateSettings(
            settings.set(lessonProps.type, LessonType.ALL.at(index)),
          );
        }}
      >
        <Tab
          label={formatMessage({
            id: "t_Guided_lessons",
            defaultMessage: "Guided lessons",
          })}
        />
        <Tab
          label={formatMessage({
            id: "t_Common_words",
            defaultMessage: "Common words",
          })}
        />
        <Tab
          label={formatMessage({
            id: "t_Books",
            defaultMessage: "Books",
          })}
        />
        <Tab
          label={formatMessage({
            id: "t_Custom_text",
            defaultMessage: "Custom text",
          })}
        />
        <Tab
          label={formatMessage({
            id: "t_Source_code",
            defaultMessage: "Source code",
          })}
        />
        <Tab
          label={formatMessage({
            id: "t_Numbers",
            defaultMessage: "Numbers",
          })}
        />
        <Tab
          label={formatMessage({
            id: "patternPractice.tab",
            defaultMessage: "Pattern practice",
          })}
        />
      </TabList>
      {patternPractice ? (
        <PatternPracticeScreen />
      ) : (
        <LessonLoader>
          {(lesson) => (
            <>
              {tabBody(settings, lesson)}
              <LessonPreview lesson={lesson} />
              <DailyGoalSettings />
            </>
          )}
        </LessonLoader>
      )}
    </>
  );
}

function tabBody(settings: Settings, lesson: Lesson): ReactNode {
  switch (settings.get(lessonProps.type)) {
    case LessonType.GUIDED:
      return <GuidedLessonSettings lesson={lesson as GuidedLesson} />;
    case LessonType.WORDLIST:
      return <WordListLessonSettings lesson={lesson as WordListLesson} />;
    case LessonType.BOOKS:
      return <BooksLessonSettings lesson={lesson as BooksLesson} />;
    case LessonType.CUSTOM:
      return <CustomTextLessonSettings lesson={lesson as CustomTextLesson} />;
    case LessonType.CODE:
      return <CodeLessonSettings lesson={lesson as CodeLesson} />;
    case LessonType.NUMBERS:
      return <NumbersLessonSettings lesson={lesson as NumbersLesson} />;
    default:
      throw new Error();
  }
}
