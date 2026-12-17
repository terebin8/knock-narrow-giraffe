# Contextual typing observations

Guided lessons collect contextual input observations by default. Collection can
be disabled in practice settings; custom text and other lesson types are not
collected. Completed lessons are saved in a separate IndexedDB database, scoped
to the current account or anonymous browser history. Incomplete, reset, and
skipped lessons are discarded. Users can delete their contextual data for the
current account from the same browser in practice settings.

The observations are private browser-local data, not part of ordinary results,
public profiles, or highscores. They are **not synchronized between devices**,
including for signed-in users. Clearing ordinary result history does not clear
contextual data; use the separate deletion control. Existing historical results
remain unchanged and cannot supply missing word-level context.

An observation records each normalized input, its cursor positions, feedback,
the target word and its code-point position, timing, language, layout, and any
steps accepted by the typing state machine. An input may advance several steps
or none, and edits may move the cursor backwards. Observations are input events,
not independent character-level training examples; a future model must align
attempts and corrections before computing error rates. Explicitly corrected
substitutions, corrected repeated-key duplications, explicitly corrected adjacent
transpositions, and word skips are classified after the lesson; ambiguous
events remain `other`. Skipped word characters are represented by the accepted
steps of the skip event.
Monotonic input timestamps are distinct from wall-clock times.

Future work must add private authenticated synchronization and expand
classification before contextual collection can be considered complete.
Error Training does not yet exist; when added, it needs its own default-on
collection setting and a separate source tag, without affecting guided progress.

## Initial character baseline

The practice package exposes a pure character-error baseline over loaded
observations. It resolves accepted input steps into character-position samples,
counts each `(session, text position)` once, and uses the user's global
character error rate as a smoothed prior for per-character rates. Unseen
characters inherit that prior with zero confidence. By default, only guided
observations are included; callers must opt in to other sources explicitly.

Word risk combines character marginals as `1 - product(1 - p)`, an independence
approximation.

## Experimental contextual model and evaluation

A separate experimental model uses the same resolved outcomes as the baseline.
It conditions on configurable previous and following characters, word position,
and adjacent repetition, each combined with the intended character. It averages
separately smoothed feature estimates around the baseline; feature matches are
not independent samples. Unseen contexts fall back to the baseline. Contextual
sample counts indicate exposure, not statistical confidence. Error types and
substitutions currently use baseline character counts, not contextual counts.
Callers can filter by language and layout when building and evaluating the
model; without those filters, observations from different configurations are
combined.
Recovered characters without a reliably known word context are excluded from
contextual feature training and evaluation, but remain in the baseline.

Temporal evaluation expects completed sessions as input, trains on earlier
sessions, and tests on later sessions, rejecting overlapping intervals. Both
models use the same test positions; word metrics include only fully observed
words. It reports character
and word log loss, Brier score, precision and recall at a 0.5 threshold,
calibration bins, and error classification counts. Synthetic tests exercise the
comparison, but no real-history improvement has been established. The baseline
remains the preferred model pending sufficient held-out real data.
Prediction-based practice has not been implemented yet.

The practice toolbar's Error diagnostics button opens a local-only comparison
for the current account, language, and keyboard layout. Navigating away from
practice discards an unfinished lesson. The screen requires at least two
completed guided lessons and displays held-out sample counts, metrics, and
calibration. Small samples and small differences are not evidence of
improvement. No typing history is uploaded by diagnostics.

The word-risk comparison groups the same held-out complete words by whether
they contained errors, reporting each model's average predicted risk and the
mean paired log-loss difference (contextual minus baseline). It also reports
multi-error words and partially observed words excluded from word evaluation.
Words with no usable character context cannot be counted. This
helps distinguish overprediction on error-free words from underprediction on
error words; it does not identify a causal explanation, and the independence
approximation and small or correlated samples remain important limitations.
Character average precision evaluates ranking without the 50% threshold,
grouping tied predictions; the held-out error rate is its no-skill reference.

## Initial pattern discovery

The practice package exposes a pure local API that discovers candidates from
resolved character outcomes, not individual keystrokes. It considers the
intended character at the beginning, middle, or end of a word and the
immediately preceding or following character. Definitions are structured and
can be matched against unseen words using Unicode code-point positions.

Each candidate is compared with other contexts for the same intended character,
excluding its own occurrences. It reports raw rates, their difference in
percentage points, distinct session counts, up to five example words, and the
latest completion timestamp of a matching session. Candidates with no
comparison group are retained as insufficient; candidates with a non-positive
observed difference are omitted. Sources default to guided lessons, with
optional language and layout filters.

Ranking discounts sparse match and comparison groups and few distinct sessions.
The `insufficient`/`exploratory` label is a sample-size heuristic, **not** a
confidence interval or significance test. Discovery checks many overlapping,
correlated patterns and uses the same data to find and rank them, so even
exploratory candidates can be false positives. They should not be presented as
established without independent validation.

The diagnostics screen links to a local pattern browser for the current
account, language, and keyboard layout. It displays the matching and comparison
counts, error rates, session counts, differences, example words, and heuristic
data-sufficiency labels. Candidates can be filtered and sorted; no history is
uploaded. Validation on independent real history remains future work.

## Pattern-targeted word generation

The practice package exposes a pure generator that accepts selected structured
patterns, a language word list, and the included keys from a guided lesson.
`unlockedCodePoints` obtains the latter from `LessonKeys`; callers must use the
current guided lesson's keys, not all keys on the keyboard. Dictionary entries
containing locked characters or whitespace are excluded. The generator does
not synthesize words or silently broaden the alphabet.

The caller supplies the word count, minimum fraction of words that must match a
selected pattern, and random source. When there are enough word slots, the
generator includes each matchable pattern, increasing the target fraction if
needed, and uses nonmatching words for the remainder. Words may repeat,
particularly when the candidate pool is small; when there are no nonmatching
words, every word is a target. Results identify
matching patterns and code-point positions, as well as unavailable or
unrepresented patterns. If no eligible or matching dictionary words exist, it
returns an explicit unavailable result rather than an unrelated lesson.
The **Pattern practice** tab under practice settings opens pattern selection
directly. It uses guided lesson keys even if another regular lesson type is
selected, without changing that selection. Pending settings changes are used
for the session but are saved only with **Done**. Users can start directly or
preview generated words; if a selected pattern is not represented, the preview
is shown first so the user can review the warning. The detailed pattern
browser remains available from the practice screen.

The separate experimental session continuously generates word sets.
Within each data-sufficiency group the list is ordered by observed
error rate; insufficient-data candidates are hidden unless requested.
Selection shortcuts apply to the
visible list, except that exploratory-only selection excludes insufficient
candidates. A session shows last-set accuracy and speed, plus each selected
pattern's first and most recent set containing observations. These per-position
error rates are descriptive, may overlap, and do not establish improvement.
Practice observations and metrics are kept only in memory until leaving the
session; they are not saved, used to update discovered patterns, or added to
ordinary results or lesson progression.
