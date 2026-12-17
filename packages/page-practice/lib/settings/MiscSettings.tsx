import { lessonProps } from "@keybr/lesson";
import { usePageData } from "@keybr/pages-shared";
import { SpeedUnit, uiProps } from "@keybr/result";
import { useSettings } from "@keybr/settings";
import {
  Button,
  CheckBox,
  Description,
  Explainer,
  Field,
  FieldList,
  FieldSet,
  OptionList,
} from "@keybr/widget";
import { type ReactNode, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import {
  ContextualDataStorage,
  contextualUserKey,
} from "../practice/contextual-storage.ts";

export function MiscSettings(): ReactNode {
  const { formatMessage } = useIntl();
  return (
    <>
      <FieldSet
        legend={formatMessage({
          id: "t_Interface_options",
          defaultMessage: "Interface options",
        })}
      >
        <SpeedUnitProp />
      </FieldSet>
      <FieldSet
        legend={formatMessage({
          id: "settings.contextualData.legend",
          defaultMessage: "Personalized error analysis",
        })}
      >
        <ContextualDataProp />
      </FieldSet>
    </>
  );
}

function ContextualDataProp(): ReactNode {
  const { formatMessage } = useIntl();
  const { settings, updateSettings } = useSettings();
  const { user } = usePageData();
  const [deleteStatus, setDeleteStatus] = useState<"deleted" | "error" | null>(
    null,
  );
  return (
    <>
      <FieldList>
        <Field>
          <CheckBox
            label={formatMessage({
              id: "settings.contextualData.guided",
              defaultMessage: "Collect contextual data from guided lessons",
            })}
            checked={settings.get(lessonProps.guided.collectContextualData)}
            onChange={(value) => {
              updateSettings(
                settings.set(lessonProps.guided.collectContextualData, value),
              );
            }}
          />
        </Field>
      </FieldList>
      <Description>
        <FormattedMessage
          id="settings.contextualData.description"
          defaultMessage="When enabled, guided lessons save the words you practice and character-level typing outcomes in this browser to personalize error analysis. This data is not synchronized to other devices. Custom text is never collected."
        />
      </Description>
      <Button
        label={formatMessage({
          id: "settings.contextualData.delete",
          defaultMessage: "Delete contextual data from this browser",
        })}
        onClick={() => {
          if (
            window.confirm(
              formatMessage({
                id: "settings.contextualData.delete.confirm",
                defaultMessage:
                  "Delete your contextual typing data from this browser? This cannot be undone.",
              }),
            )
          ) {
            setDeleteStatus(null);
            new ContextualDataStorage(contextualUserKey(user?.id ?? null))
              .clear()
              .then(() => setDeleteStatus("deleted"))
              .catch((error: unknown) => {
                console.error("Cannot delete contextual typing data", error);
                setDeleteStatus("error");
              });
          }
        }}
      />
      {deleteStatus === "deleted" && (
        <p role="status">
          <FormattedMessage
            id="settings.contextualData.deleted"
            defaultMessage="Contextual typing data deleted from this browser."
          />
        </p>
      )}
      {deleteStatus === "error" && (
        <p role="alert">
          <FormattedMessage
            id="settings.contextualData.delete.error"
            defaultMessage="Could not delete contextual typing data."
          />
        </p>
      )}
    </>
  );
}

function SpeedUnitProp(): ReactNode {
  const { formatMessage } = useIntl();
  const { settings, updateSettings } = useSettings();
  return (
    <>
      <FieldList>
        <Field>
          <FormattedMessage
            id="t_Measure_typing_speed_in:"
            defaultMessage="Measure typing speed in:"
          />
        </Field>
        <Field>
          <OptionList
            options={SpeedUnit.ALL.map((item) => ({
              value: item.id,
              name: formatMessage(item.name),
            }))}
            value={settings.get(uiProps.speedUnit).id}
            onSelect={(id) => {
              updateSettings(
                settings.set(uiProps.speedUnit, SpeedUnit.ALL.get(id)),
              );
            }}
          />
        </Field>
      </FieldList>
      <Explainer>
        <Description>
          <FormattedMessage
            id="settings.typingSpeedUnit.description"
            defaultMessage="For the purpose of typing measurement, each word is standardized to be five characters or keystrokes in English, including spaces and punctuation."
          />
        </Description>
      </Explainer>
    </>
  );
}
