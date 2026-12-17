import { keyboardProps } from "@keybr/keyboard";
import { Screen, usePageData } from "@keybr/pages-shared";
import { useSettings } from "@keybr/settings";
import { Button, Header, useView } from "@keybr/widget";
import { useEffect, useMemo, useState } from "react";
import { FormattedDate, FormattedMessage, useIntl } from "react-intl";
import {
  ContextualDataStorage,
  contextualUserKey,
} from "../practice/contextual-storage.ts";
import {
  type DiscoveredErrorPattern,
  discoverErrorPatterns,
  type ErrorPatternDefinition,
} from "../practice/error-patterns.ts";
import { views } from "../views.tsx";
import * as styles from "./PatternsScreen.module.less";

type State =
  | { readonly status: "loading" }
  | {
      readonly status: "ready";
      readonly patterns: readonly DiscoveredErrorPattern[];
    }
  | { readonly status: "error" };

type Sort =
  "ranking" | "errorRate" | "effectSize" | "observations" | "sufficiency";
const sorts: readonly string[] = [
  "ranking",
  "errorRate",
  "effectSize",
  "observations",
  "sufficiency",
];
const pageSize = 25;

export function PatternsScreen() {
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
          id="patterns.title"
          defaultMessage="Discovered error patterns"
        />
      </Header>
      <p>
        <FormattedMessage
          id="patterns.privacy"
          defaultMessage="Patterns use guided lessons stored in this browser for your current account, language ({language}), and keyboard layout ({layout}). This screen does not upload your history."
          values={{ language: languageId, layout: layoutId }}
        />
      </p>
      <p>
        <FormattedMessage
          id="patterns.caution"
          defaultMessage="These are exploratory associations, not proven causes or validated predictions. Patterns may overlap, and small or correlated samples can be misleading. Pattern-based practice is not available yet."
        />
      </p>
      <PatternsContent
        key={JSON.stringify([userKey, languageId, layoutId])}
        userKey={userKey}
        languageId={languageId}
        layoutId={layoutId}
      />
      <Button
        label={formatMessage({
          id: "patterns.back",
          defaultMessage: "Back to diagnostics",
        })}
        onClick={() => setView("diagnostics")}
      />
    </Screen>
  );
}

function PatternsContent({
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
        const patterns = discoverErrorPatterns(observations, {
          languageId,
          layoutId,
        });
        setState({ status: "ready", patterns });
      })
      .catch((error: unknown) => {
        if (active) {
          console.error("Could not discover contextual error patterns", error);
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
            id="patterns.loading"
            defaultMessage="Loading local history..."
          />
        </p>
      );
    case "error":
      return (
        <p role="alert">
          <FormattedMessage
            id="patterns.error"
            defaultMessage="Could not load or analyze local history. Check browser storage and try again."
          />
        </p>
      );
    case "ready":
      return <PatternsList patterns={state.patterns} />;
  }
}

function PatternsList({
  patterns,
}: {
  readonly patterns: readonly DiscoveredErrorPattern[];
}) {
  const [sort, setSort] = useState<Sort>("ranking");
  const [minRate, setMinRate] = useState("0");
  const [minObservations, setMinObservations] = useState("0");
  const [page, setPage] = useState(0);
  const validRate =
    minRate.trim() !== "" &&
    Number.isFinite(Number(minRate)) &&
    Number(minRate) >= 0 &&
    Number(minRate) <= 100;
  const validCount =
    minObservations.trim() !== "" &&
    Number.isSafeInteger(Number(minObservations)) &&
    Number(minObservations) >= 0;
  const filtered = useMemo(() => {
    if (!validRate || !validCount) return [];
    return patterns
      .filter(
        (pattern) =>
          pattern.errorRate * 100 >= Number(minRate) &&
          pattern.observations >= Number(minObservations),
      )
      .slice()
      .sort((a, b) => {
        const value = (pattern: DiscoveredErrorPattern): number => {
          switch (sort) {
            case "ranking":
              return pattern.score;
            case "errorRate":
              return pattern.errorRate;
            case "effectSize":
              return pattern.effectSize ?? -Infinity;
            case "observations":
              return pattern.observations;
            case "sufficiency":
              return Number(pattern.reliability === "exploratory");
          }
        };
        const left = value(a);
        const right = value(b);
        return (
          (left === right ? 0 : right - left) ||
          b.score - a.score ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
        );
      });
  }, [patterns, sort, minRate, minObservations, validRate, validCount]);
  const { formatMessage, formatNumber } = useIntl();
  const pages = Math.ceil(filtered.length / pageSize);
  const currentPage = Math.min(page, Math.max(0, pages - 1));
  return (
    <>
      <div className={styles.filters}>
        <label className={styles.filter}>
          <FormattedMessage id="patterns.sort" defaultMessage="Sort by" />
          <select
            value={sort}
            onChange={(event) => {
              const value = event.target.value;
              if (isSort(value)) {
                setSort(value);
                setPage(0);
              }
            }}
          >
            <option value="ranking">
              <FormattedMessage
                id="patterns.sortRanking"
                defaultMessage="Evidence-weighted ranking"
              />
            </option>
            <option value="errorRate">
              <FormattedMessage
                id="patterns.sortRate"
                defaultMessage="Observed error rate"
              />
            </option>
            <option value="effectSize">
              <FormattedMessage
                id="patterns.sortEffect"
                defaultMessage="Difference from comparison"
              />
            </option>
            <option value="observations">
              <FormattedMessage
                id="patterns.sortCount"
                defaultMessage="Observation count"
              />
            </option>
            <option value="sufficiency">
              <FormattedMessage
                id="patterns.sortSufficiency"
                defaultMessage="Data sufficiency"
              />
            </option>
          </select>
        </label>
        <label className={styles.filter}>
          <FormattedMessage
            id="patterns.minRate"
            defaultMessage="Minimum error rate (%)"
          />
          <input
            type="number"
            min="0"
            max="100"
            step="any"
            value={minRate}
            onChange={(event) => {
              setMinRate(event.target.value);
              setPage(0);
            }}
          />
        </label>
        <label className={styles.filter}>
          <FormattedMessage
            id="patterns.minCount"
            defaultMessage="Minimum observations"
          />
          <input
            type="number"
            min="0"
            step="1"
            value={minObservations}
            onChange={(event) => {
              setMinObservations(event.target.value);
              setPage(0);
            }}
          />
        </label>
      </div>
      {!validRate || !validCount ? (
        <p role="alert">
          <FormattedMessage
            id="patterns.invalidFilters"
            defaultMessage="Enter an error rate from 0 to 100 and a non-negative whole number of observations."
          />
        </p>
      ) : filtered.length === 0 ? (
        <p role="status">
          {patterns.length === 0 ? (
            <FormattedMessage
              id="patterns.empty"
              defaultMessage="No error patterns found in the current guided history. Completed lessons with errors may reveal candidates."
            />
          ) : (
            <FormattedMessage
              id="patterns.noMatches"
              defaultMessage="No patterns match these filters."
            />
          )}
        </p>
      ) : (
        <>
          <p>
            <FormattedMessage
              id="patterns.shown"
              defaultMessage="Showing {first}–{last} of {total} candidates."
              values={{
                first: currentPage * pageSize + 1,
                last: Math.min((currentPage + 1) * pageSize, filtered.length),
                total: filtered.length,
              }}
            />
          </p>
          <p>
            <FormattedMessage
              id="patterns.comparisonHelp"
              defaultMessage="Comparison uses other contexts for the same character. Difference is observed error rate minus comparison rate, in percentage points. Data sufficiency is a sample-size heuristic, not statistical confidence."
            />
          </p>
          <div className={styles.tableContainer}>
            <table className={styles.table}>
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
                      id="patterns.matching"
                      defaultMessage="Matching observations"
                    />
                  </th>
                  <th scope="col">
                    <FormattedMessage
                      id="patterns.comparison"
                      defaultMessage="Comparison observations"
                    />
                  </th>
                  <th scope="col">
                    <FormattedMessage
                      id="patterns.effect"
                      defaultMessage="Difference"
                    />
                  </th>
                  <th scope="col">
                    <FormattedMessage
                      id="patterns.sufficiency"
                      defaultMessage="Data sufficiency"
                    />
                  </th>
                  <th scope="col">
                    <FormattedMessage
                      id="patterns.examples"
                      defaultMessage="Example words"
                    />
                  </th>
                  <th scope="col">
                    <FormattedMessage
                      id="patterns.updated"
                      defaultMessage="Last updated"
                    />
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered
                  .slice(currentPage * pageSize, (currentPage + 1) * pageSize)
                  .map((pattern) => (
                    <tr key={pattern.id}>
                      <th scope="row">
                        <PatternName definition={pattern.definition} />
                      </th>
                      <td>
                        <PatternCounts
                          errors={pattern.errors}
                          observations={pattern.observations}
                          sessions={pattern.sessions}
                          rate={pattern.errorRate}
                        />
                      </td>
                      <td>
                        <PatternCounts
                          errors={pattern.baselineErrors}
                          observations={pattern.baselineObservations}
                          sessions={pattern.baselineSessions}
                          rate={pattern.baselineErrorRate}
                        />
                      </td>
                      <td>
                        {pattern.effectSize == null ? (
                          <FormattedMessage
                            id="patterns.unavailable"
                            defaultMessage="Not available"
                          />
                        ) : (
                          <FormattedMessage
                            id="patterns.percentagePoints"
                            defaultMessage="{value} percentage points"
                            values={{
                              value: formatNumber(pattern.effectSize * 100, {
                                maximumFractionDigits: 1,
                              }),
                            }}
                          />
                        )}
                      </td>
                      <td>
                        {pattern.reliability === "insufficient" ? (
                          <FormattedMessage
                            id="patterns.insufficient"
                            defaultMessage="Insufficient data"
                          />
                        ) : (
                          <FormattedMessage
                            id="patterns.exploratory"
                            defaultMessage="Exploratory"
                          />
                        )}
                      </td>
                      <td>{pattern.examples.join(", ")}</td>
                      <td>
                        <FormattedDate
                          value={pattern.lastUpdated}
                          year="numeric"
                          month="short"
                          day="numeric"
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className={styles.pages}>
              <Button
                disabled={currentPage === 0}
                label={formatMessage({
                  id: "patterns.previousPage",
                  defaultMessage: "Previous",
                })}
                onClick={() => setPage(currentPage - 1)}
              />
              <FormattedMessage
                id="patterns.page"
                defaultMessage="Page {page} of {pages}"
                values={{ page: currentPage + 1, pages }}
              />
              <Button
                disabled={currentPage + 1 >= pages}
                label={formatMessage({
                  id: "patterns.nextPage",
                  defaultMessage: "Next",
                })}
                onClick={() => setPage(currentPage + 1)}
              />
            </div>
          )}
        </>
      )}
    </>
  );
}

function isSort(value: string): value is Sort {
  return sorts.includes(value);
}

function PatternName({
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

function PatternCounts({
  errors,
  observations,
  sessions,
  rate,
}: {
  readonly errors: number;
  readonly observations: number;
  readonly sessions: number;
  readonly rate: number | null;
}) {
  const { formatNumber } = useIntl();
  return (
    <FormattedMessage
      id="patterns.counts"
      defaultMessage="{errors} / {observations} errors ({rate}); {sessions, plural, one {# session} other {# sessions}}"
      values={{
        errors,
        observations,
        sessions,
        rate:
          rate == null ? (
            <FormattedMessage
              id="patterns.unavailable"
              defaultMessage="Not available"
            />
          ) : (
            formatNumber(rate, { style: "percent", maximumFractionDigits: 1 })
          ),
      }}
    />
  );
}
