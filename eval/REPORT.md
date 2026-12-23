# emojitap fun-pick eval

Question: are emojitap's fun picks on the decider at least as good as the baseline picker's picks?

Frozen inputs (sha256, see eval/frozen.json): set.json `4d40b665946890f1e56de827c0585f6acae5c291708e921b7c6c089bd1f4bdf5`, decider prompt `e2d8df1a8d91113d3380fe2287f2e94427be10360423520729d545ab207ffad1`, vocab.json `7ce07c55adf10f263f74a62a57089a5e8801b14797968c79ca5c35676642718f`. Set seed: 20261012 (eval/make-set.mjs). Earlier runs: eval/REPORT-run*.md.

## Results

| comparison                   | emojitap-decider wins | other wins | ties | decided | judge timeouts | total entries |
| ---------------------------- | --------------------- | ---------- | ---- | ------- | -------------- | ------------- |
| emojitap_decider vs baseline | 82                    | 63         | 55   | 145     | 0              | 200           |
| emojitap_decider vs keywords | 130                   | 30         | 40   | 160     | 0              | 200           |

A "tie" includes: both sides picked the same quality emoji, the two judged orders disagreed (position bias), and the entries where one or both contestants made no pick at all (never judged — see eval/judge.mjs).

## Decider call failures

Non-"picked"/"chosen" outcomes from eval/results/picks.json's reason fields (timeouts, errors, out-of-credit):

- baseline: {}
- emojitap-decider: {}
- keywords: {}

## Switch rule

emojitap-on-the-decider switches the baseline picker when it has decided at least one comparison against baseline and its wins are at least its losses.

Decided: 145, emojitap-decider wins: 82, baseline wins: 63.

**Outcome: SWITCH to emojitap-on-the-decider.**
