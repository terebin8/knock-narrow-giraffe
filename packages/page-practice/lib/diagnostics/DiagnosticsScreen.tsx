import { keyboardProps } from "@keybr/keyboard";
import { Screen, usePageData } from "@keybr/pages-shared";
import { useSettings } from "@keybr/settings";
import { Button, Header, useView } from "@keybr/widget";
import { useEffect, useState } from "react";
import { FormattedMessage, FormattedNumber, useIntl } from "react-intl";
import {
  ContextualDataStorage,
  contextualUserKey,
} from "../practice/contextual-storage.ts";
import {
  evaluateTemporalPredictions,
  type ModelEvaluation,
  type PredictionMetrics,
  type WordRiskComparison,
} from "../practice/prediction-evaluation.ts";
import { views } from "../views.tsx";
import * as styles from "./DiagnosticsScreen.module.less";

type Evaluation = ReturnType<typeof evaluateTemporalPredictions>;
type State =
  | { readonly status: "loading" }
  | { readonly status: "insufficient"; readonly sessions: number }
  | { readonly status: "ready"; readonly evaluation: Evaluation }
  | { readonly status: "error" };

export function DiagnosticsScreen() {
  const { user } = usePageData();
  const { settings } = useSettings();
  const { setView } = useView(views);
  const { formatMessage } = useIntl();
  const userKey = contextualUserKey(user?.id ?? null);
  const languageId = settings.get(keyboardProps.language).id;
  const layoutId = settings.get(keyboardProps.layout).id;
  return (
    <Screen>
      <Header level={1}>
        <FormattedMessage
          id="diagnostics.title"
          defaultMessage="Error prediction diagnostics"
        />
      </Header>
      <p>
        <FormattedMessage
          id="diagnostics.privacy"
          defaultMessage="This experimental comparison uses guided lessons stored on this browser for your current account, language ({language}), and keyboard layout ({layout}). Diagnostics does not upload your typing history."
          values={{ language: languageId, layout: layoutId }}
        />
      </p>
      <DiagnosticsContent
        key={JSON.stringify([userKey, languageId, layoutId])}
        userKey={userKey}
        languageId={languageId}
        layoutId={layoutId}
      />
      <Button
        label={formatMessage({
          id: "patterns.open",
          defaultMessage: "Browse error patterns",
        })}
        onClick={() => setView("patterns")}
      />
      <Button
        label={formatMessage({
          id: "diagnostics.back",
          defaultMessage: "Back to practice",
        })}
        onClick={() => setView("practice")}
      />
    </Screen>
  );
}

function DiagnosticsContent({
  userKey,
  languageId,
  layoutId,
}: {
  readonly userKey: string;
  readonly languageId: string;
  readonly layoutId: string;
}) {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let active = true;
    new ContextualDataStorage(userKey)
      .load()
      .then((observations) => {
        if (!active) return;
        const selected = observations.filter(
          (item) =>
            item.source === "guided" &&
            item.languageId === languageId &&
            item.layoutId === layoutId,
        );
        const sessions = new Set(selected.map((item) => item.sessionId)).size;
        if (sessions < 2) {
          setState({ status: "insufficient", sessions });
        } else {
          setState({
            status: "ready",
            evaluation: evaluateTemporalPredictions(selected),
          });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          console.error("Could not evaluate contextual typing history", error);
          setState({ status: "error" });
        }
      });
    return () => {
      active = false;
    };
  }, [userKey, languageId, layoutId]);

  switch (state.status) {
    case "loading":
      return (
        <p role="status">
          <FormattedMessage
            id="diagnostics.loading"
            defaultMessage="Loading local history..."
          />
        </p>
      );
    case "insufficient":
      return (
        <p role="status">
          <FormattedMessage
            id="diagnostics.insufficient"
            defaultMessage="Found {sessions, plural, one {# completed guided lesson} other {# completed guided lessons}} for this language and layout. At least two are required; substantially more are needed for meaningful results."
            values={{ sessions: state.sessions }}
          />
        </p>
      );
    case "error":
      return (
        <p role="alert">
          <FormattedMessage
            id="diagnostics.error"
            defaultMessage="Could not load or evaluate local history. Check browser storage and ensure recorded sessions do not overlap in time."
          />
        </p>
      );
    case "ready":
      return <EvaluationResults evaluation={state.evaluation} />;
  }
}

function EvaluationResults({
  evaluation,
}: {
  readonly evaluation: Evaluation;
}) {
  const { baseline, contextual } = evaluation;
  return (
    <>
      <p>
        <FormattedMessage
          id="diagnostics.split"
          defaultMessage="Earlier lessons used for training: {training}. Later lessons held out for testing: {testing}."
          values={{
            training: evaluation.trainingSessions,
            testing: evaluation.testSessions,
          }}
        />
      </p>
      <p>
        <FormattedMessage
          id="diagnostics.caution"
          defaultMessage="These results are exploratory, especially with few lessons or errors. Lower log loss and Brier score are better; differences alone do not prove improvement. The contextual model is not used in practice."
        />
      </p>
      <p>
        <FormattedMessage
          id="diagnostics.samples"
          defaultMessage="Held-out character positions: {characters}; errors: {errors}; complete words: {words}."
          values={{
            characters: baseline.character.count,
            errors: baseline.errorClassification.total,
            words: baseline.word.count,
          }}
        />
      </p>
      <MetricsTable baseline={baseline} contextual={contextual} />
      <p>
        <FormattedMessage
          id="diagnostics.metricsHelp"
          defaultMessage="Probabilities are shown as decimals. Word scores use an independence approximation. Precision and recall use a 50% threshold; not available means the denominator was zero. Both models use the same baseline error-type predictions, including ambiguous errors."
        />
      </p>
      <p>
        <FormattedMessage
          id="diagnostics.averagePrecisionHelp"
          defaultMessage="Average precision measures how well error positions rank above correct positions without a fixed threshold. Higher is better; the observed error rate is the no-skill reference."
        />
      </p>
      <WordComparison comparison={evaluation.wordComparison} />
      <CalibrationTable
        baseline={baseline.character}
        contextual={contextual.character}
      />
      <p>
        <FormattedMessage
          id="diagnostics.calibrationHelp"
          defaultMessage="Calibration compares average predicted character error probability with the observed error rate in each prediction range. Probabilities are shown as decimals; empty ranges are omitted."
        />
      </p>
    </>
  );
}

function WordComparison({
  comparison,
}: {
  readonly comparison: WordRiskComparison;
}) {
  const rows = [
    {
      label: (
        <FormattedMessage
          id="diagnostics.wordGroupAll"
          defaultMessage="All complete words"
        />
      ),
      group: comparison.all,
    },
    {
      label: (
        <FormattedMessage
          id="diagnostics.wordGroupErrors"
          defaultMessage="Words with errors"
        />
      ),
      group: comparison.withErrors,
    },
    {
      label: (
        <FormattedMessage
          id="diagnostics.wordGroupCorrect"
          defaultMessage="Words without errors"
        />
      ),
      group: comparison.withoutErrors,
    },
  ];
  return (
    <>
      <Header level={2}>
        <FormattedMessage
          id="diagnostics.wordComparison"
          defaultMessage="Held-out word risk comparison"
        />
      </Header>
      <p>
        <FormattedMessage
          id="diagnostics.wordComparisonCounts"
          defaultMessage="Words with multiple error positions: {multiple}. Partially observed words excluded: {excluded}."
          values={{
            multiple: comparison.multipleErrorWords,
            excluded: comparison.excludedIncompleteWords,
          }}
        />
      </p>
      <p>
        <FormattedMessage
          id="diagnostics.observedWordRate"
          defaultMessage="Observed fraction of complete words with errors: {rate}."
          values={{
            rate: (
              <Metric
                value={
                  comparison.all.count
                    ? comparison.withErrors.count / comparison.all.count
                    : null
                }
              />
            ),
          }}
        />
      </p>
      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.wordGroup"
                  defaultMessage="Word group"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.wordCount"
                  defaultMessage="Words"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.wordBaselineRisk"
                  defaultMessage="Baseline mean risk"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.wordContextualRisk"
                  defaultMessage="Contextual mean risk"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.wordLossDifference"
                  defaultMessage="Log loss difference"
                />
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, group }, index) => (
              <tr key={index}>
                <th scope="row">{label}</th>
                <td>{group.count}</td>
                <td>
                  <Metric value={group.baselineMeanProbability} />
                </td>
                <td>
                  <Metric value={group.contextualMeanProbability} />
                </td>
                <td>
                  <Metric value={group.logLossDifference} digits={5} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <FormattedMessage
          id="diagnostics.wordComparisonHelp"
          defaultMessage="The same held-out words are compared in both models. Log loss difference is contextual minus baseline: negative favors contextual. Compare mean risk with the observed fraction of words with errors. Error positions in the same word may be dependent; small groups are inconclusive."
        />
      </p>
    </>
  );
}

function MetricsTable({
  baseline,
  contextual,
}: {
  readonly baseline: ModelEvaluation;
  readonly contextual: ModelEvaluation;
}) {
  const rows = [
    {
      id: "characterLogLoss",
      label: (
        <FormattedMessage
          id="diagnostics.characterLogLoss"
          defaultMessage="Character log loss"
        />
      ),
      baseline: baseline.character.logLoss,
      contextual: contextual.character.logLoss,
    },
    {
      id: "characterBrier",
      label: (
        <FormattedMessage
          id="diagnostics.characterBrier"
          defaultMessage="Character Brier score"
        />
      ),
      baseline: baseline.character.brierScore,
      contextual: contextual.character.brierScore,
    },
    {
      id: "wordLogLoss",
      label: (
        <FormattedMessage
          id="diagnostics.wordLogLoss"
          defaultMessage="Word log loss"
        />
      ),
      baseline: baseline.word.logLoss,
      contextual: contextual.word.logLoss,
    },
    {
      id: "wordBrier",
      label: (
        <FormattedMessage
          id="diagnostics.wordBrier"
          defaultMessage="Word Brier score"
        />
      ),
      baseline: baseline.word.brierScore,
      contextual: contextual.word.brierScore,
    },
    {
      id: "precision",
      label: (
        <FormattedMessage
          id="diagnostics.precision"
          defaultMessage="Character precision (50% threshold)"
        />
      ),
      baseline: baseline.character.precision,
      contextual: contextual.character.precision,
    },
    {
      id: "averagePrecision",
      label: (
        <FormattedMessage
          id="diagnostics.averagePrecision"
          defaultMessage="Character average precision (ranking)"
        />
      ),
      baseline: baseline.character.averagePrecision,
      contextual: contextual.character.averagePrecision,
    },
    {
      id: "recall",
      label: (
        <FormattedMessage
          id="diagnostics.recall"
          defaultMessage="Character recall (50% threshold)"
        />
      ),
      baseline: baseline.character.recall,
      contextual: contextual.character.recall,
    },
    {
      id: "classification",
      label: (
        <FormattedMessage
          id="diagnostics.classification"
          defaultMessage="Error classification accuracy"
        />
      ),
      baseline: accuracy(baseline),
      contextual: accuracy(contextual),
    },
  ];
  return (
    <div className={styles.tableContainer}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">
              <FormattedMessage
                id="diagnostics.metric"
                defaultMessage="Metric"
              />
            </th>
            <th scope="col">
              <FormattedMessage
                id="diagnostics.baseline"
                defaultMessage="Character baseline"
              />
            </th>
            <th scope="col">
              <FormattedMessage
                id="diagnostics.contextual"
                defaultMessage="Contextual model"
              />
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">{row.label}</th>
              <td>
                <Metric value={row.baseline} />
              </td>
              <td>
                <Metric value={row.contextual} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function accuracy(evaluation: ModelEvaluation): number | null {
  const { correct, total } = evaluation.errorClassification;
  return total ? correct / total : null;
}

function Metric({
  value,
  digits = 3,
}: {
  readonly value: number | null;
  readonly digits?: number;
}) {
  return value == null ? (
    <FormattedMessage
      id="diagnostics.notAvailable"
      defaultMessage="Not available"
    />
  ) : (
    <FormattedNumber
      value={value}
      minimumFractionDigits={digits}
      maximumFractionDigits={digits}
    />
  );
}

function CalibrationTable({
  baseline,
  contextual,
}: {
  readonly baseline: PredictionMetrics;
  readonly contextual: PredictionMetrics;
}) {
  return (
    <>
      <Header level={2}>
        <FormattedMessage
          id="diagnostics.calibration"
          defaultMessage="Character calibration"
        />
      </Header>
      <div className={styles.tableContainer}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.range"
                  defaultMessage="Prediction range"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.baselineCount"
                  defaultMessage="Baseline samples"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.baselinePredicted"
                  defaultMessage="Baseline predicted"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.baselineObserved"
                  defaultMessage="Baseline observed"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.contextualCount"
                  defaultMessage="Contextual samples"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.contextualPredicted"
                  defaultMessage="Contextual predicted"
                />
              </th>
              <th scope="col">
                <FormattedMessage
                  id="diagnostics.contextualObserved"
                  defaultMessage="Contextual observed"
                />
              </th>
            </tr>
          </thead>
          <tbody>
            {baseline.calibration.map((bin, index) => {
              const other = contextual.calibration[index];
              if (!bin.count && !other.count) return null;
              return (
                <tr key={index}>
                  <th scope="row">
                    <FormattedMessage
                      id="diagnostics.calibrationRange"
                      defaultMessage="{start}% to {end}%"
                      values={{ start: index * 10, end: (index + 1) * 10 }}
                    />
                  </th>
                  <td>{bin.count}</td>
                  <td>
                    <Metric value={bin.meanPrediction} />
                  </td>
                  <td>
                    <Metric value={bin.observedRate} />
                  </td>
                  <td>{other.count}</td>
                  <td>
                    <Metric value={other.meanPrediction} />
                  </td>
                  <td>
                    <Metric value={other.observedRate} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
