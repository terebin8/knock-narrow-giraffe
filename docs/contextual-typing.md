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
attempts and corrections before computing error rates. Ambiguous events are
marked `other` instead of guessing a substitution, omission, duplication, or
transposition. Monotonic input timestamps are distinct from wall-clock times.

Future work must add private authenticated synchronization and reliable
classification before contextual collection can be considered complete.
Error Training does not yet exist; when added, it needs its own default-on
collection setting and a separate source tag, without affecting guided progress.
