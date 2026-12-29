# Before starting final acceptance

For explicit user exclusions, see [check deferrals](#explicit-check-deferrals).

In a worktree, resolve its root with `git rev-parse --show-toplevel` and resolve
shared private inputs explicitly instead of counting parent-directory segments.
Before building a Viewer for an isolated check, inspect the actual mounts of
any running live Viewer. `viewer/build.mjs` writes `data/viewer/build` in its own
checkout. When live serves that directory, build in a separate checkout and
use its source and runtime mounts for the test Viewer. Verify both mount sources
before opening the browser. A different project name or port still shares the
host files if the mount sources are the same.
For a fresh Viewer checkout, run `node viewer/prepare.mjs` there before the
build and before opening a Docker project. It checks the vendor lock and
prepares `land.js`, the native-display contract, and field icons. For offline
preparation, seed the isolated checkout from the existing vendor cache first.
Define the delivery target in acceptance: implementation, an isolated stand or
an explicitly named live stand. Preserve the user's requested outcome when
writing criteria: a verified command's existence establishes capability;
correcting existing live data requires evidence of applying it to that stand.
Record an outstanding live application separately from completed implementation.
When editing Russian text on Windows, use `apply_patch` or a UTF-8 script file:
legacy PowerShell pipelines into native Node can replace Cyrillic with `?`.
The projection-controls preflight checks the resulting initial UI labels.

For viewer fixture changes, run `tools/check-viewer-fixtures-tests.ps1` before
allocating services. It reads the actual runner's conditions for Navigation and
Updates, including seed/publish/restart order, without executing runner code.
This catches missing overlap prerequisites; syntax parsing alone cannot.

For JSON/JSONL diagnostics, start with
`node tools/validation-summary.mjs <known-report-path>`. It limits output to
12 KiB and selects failures, selection identity, counts and cleanup. Read a
specific raw field only when the summary leaves a diagnostic question open;
complete reports remain in their archive. A summary is not an acceptance check.
NoData summaries retain case counts, kinds and viewport coverage. For long
child checks, use `Invoke-CheckedProcess -OutputMode Summary`: complete stdout
and stderr stay in their files, and the console shows paths, lengths and exit.

For live probes, distinguish the initial `state` from a later `failure_state`.
The summary also extracts a map state serialized inside `failure`; inspect its
time/renderer errors and HTTP status counts before reading the raw state graph.

For PowerShell runner edits, run `powershell -NoProfile -File tools/check-powershell.ps1`
before allocating services. It parses runtime scripts without executing them;
the existing Windows process check includes this guard and its valid/invalid
fixtures. Parsing catches broken quotes; argument binding still needs the
focused launcher/scenario check described in [service checks](services.md).

Use the existing CI mypy check against the current read-only workspace before
allocating a Compose project for Python type errors, when a locked validation
image is already available. Otherwise let the focused runner build it first.
Resolve the invocation from the existing `typecheck` service in
[Compose](../../compose.publication.yaml) and the full-source check in
[the checks workflow](../../.github/workflows/checks.yml); use its flags and
source directories rather than assuming a project-specific mypy config exists.
The NoData runner enforces full-source mypy and its short unit suite before
freezing inputs or starting Compose. `tools/check-field-nodata-preflight-tests.ps1`
checks this order without executing the runner or allocating services.
In PowerShell, expand a bind source in double quotes, for example
`"$((Get-Location).Path):/workspace:ro"`. Read UTF-8 repository text with
`Get-Content -Encoding UTF8` to preserve Russian diagnostics in tool output.

When combining existing scenarios in a new runner, execute each added scenario
in its focused mode before starting the full chain. Carry over its prerequisite
flags, mounts and fault coordination from the existing runner. In particular,
T8's cold-tile/warm-cache policy scenario requires `T6_TEST_FAULTS=1` in the
isolated API; selecting `T8_HTTP=1` in the check container alone is insufficient.
Confirm the intended failure and recovery through the gateway in that focused
run. A successful build or typecheck does not validate these prerequisites.

For a multi-model/field catalogue fixture, compare the baseline assumed by each
existing verifier with the state left by the preceding scenario. T5's revision
verifier compares the first scoped field with its original catalogue: run that
restart check before adding independent fields/models, then verify the expanded
catalogue after its own restart. The common-WMS runner's `-FullCatalogue` mode
implements this ordering. During Development, complete the new fixture through
its expected failure/recovery branch before freezing the full service/desktop
gate; check GRIB interval construction and the CLI's actual JSON error channel.

Wait for the runner's Prepare process to exit successfully before mutating its
stand with another scenario. Serialize publication/withdrawal fixtures within
one project. Keep synthetic source provenance bound to its actual fixture
directory and pass that same scope to withdrawal preview/apply; the private
actual-sample directory remains a separate source. Use fresh model names and
report paths for focused retries on a retained Development stand.

For catalogue/discovery edits, run the existing sample-free `test_catalogue.py`
checks before service allocation. Local Runtime/All and manual CI include them;
their 82-revision fixture detects repeated manifest reads and lost batch sharing.
The full sample-backed suite still needs the runner's `/input` mount.

For a shortened recovery scenario, reuse the seed preparation in
[run-recovery.ps1](../../publication/run-recovery.ps1), including the accepted
encoder decision and its bound evidence. Check those files on the host before
allocating Compose resources or submitting the first worker job.

For full local T5 or T27 acceptance, build `Dockerfile.publication` from the
candidate checkout with the existing [Runtime build command](../../tools/check-local.ps1).
Pass the resulting image with `-Image` and record its image ID. Source mounts
update Python files, while the image supplies their system dependencies.

For actual-sample acceptance, verify that the configured private sample exists
and matches `SAMPLE_SHA256` in `decoder/inspect_forecast.py` before allocating
the test project or pulling its service images. For T7, also verify that the runner's frozen
historical Git commit is available locally. Resolve missing prerequisites before
starting long acceptance runs.

Use unittest discovery for this repository's test files, for example
`python -m unittest discover -s tests -p test_publication_recovery.py -k capture_crash -v`.
The tests directory is not a Python package. When changing public error handling,
run the existing `test_publication_http.py` case matching
`-k sanitized_service_failure` against the isolated published service before
starting the full acceptance run. Enable `T6_HTTP=1` for the capture example and
`T4_HTTP=1` for the HTTP test in the check container; verify the selected tests
execute rather than skip. Preserve established response bodies unless
the ticket explicitly changes their contract; add retry headers independently.

Finish focused implementation checks and review fixes before the final Compose
run. Freeze the uncommitted bind-mounted inputs for the whole run. Record the
starting commit and exact source/configuration hashes, compare them with the
final input inventory, and verify that the eventual committed files match the
validated inputs. Follow [ticket completion](../../AGENTS.md#ticket-completion) for
the final commit and push. Read-only mounts still see host edits, and loaded
API workers can retain earlier code. If an input changes, archive that attempt
as development evidence and retire it; rerun the affected final gate from a
fresh project. Select evidence only when every required phase used the recorded
configuration. Do not combine a passing phase from one source revision with a
passing phase from another to establish a final result.

For new entrypoints or configuration formats, compare the collector's actual
path selection with the changed runtime and runner dependencies before freezing.
T8 uses [verify_recovery.py](../../publication/verify_recovery.py); the
[TLS checker](../../tools/check-tls.mjs) adds its own inputs. Include missing
paths in the affected gate's initial/final inventories.
For service source copies, use the generated inventory directly with
[copy-validation-inputs.mjs](../../tools/copy-validation-inputs.mjs), following
[evidence storage](../validation/evidence-storage.md). Copying the exact list
prevents a second, handwritten selector from silently omitting frozen inputs.

Reuse an unaffected unit/Python suite after a viewer-only fix when its source,
fixtures, configuration, dependencies and toolchain are unchanged. Preserve the
original result (including skips), record matching input lengths/hashes and
review the intervening diff for dependencies the manifest may omit. Repeat the
affected browser gate after its inputs change. The [T25 comparison](../validation/archives.md)
records this separation; unchanged backend hashes do not establish a new browser
result or replace a required service scenario.

When reusing an unaffected platform's complete gate after a platform-specific
runner fix, preserve both frozen snapshots and record every differing path,
length and hash. Review the actual diff and establish that it is unreachable on
the reused platform; repeat the affected platform's full gate. The
[T16 record](../validation/archives.md) covers only
its desktop cleanup change. It does not authorize other mixed-input acceptance
or imply that Android executed the newer runner bytes.

For a change confined to test orchestration, classify affected gates before
allocating another stack. Preserve each successful gate's original frozen inputs,
compare every differing path, and inspect reachability in the actual diff.
For example, moving T5 before independent WMS fixtures requires repeating the
combined service gate; unchanged application and browser-driver inputs can retain
their completed browser results. Record that dependency proof once alongside
the snapshots. In progress reports, name the gate's purpose (WMS/QGIS acceptance)
and distinguish required checks from retries caused by fixture/driver defects.

Before freezing changed inputs, compare their working-file bytes with Git's
prospective filtered contents. Include newly added input files. For each path:

```powershell
$ErrorActionPreference = 'Stop'
$validationInput = 'tools/check_evidence.py'
$workingObject = & git hash-object --no-filters -- $validationInput
if ($LASTEXITCODE -ne 0) { throw 'Cannot hash working input' }
$storedObject = & git hash-object "--path=$validationInput" -- $validationInput
if ($LASTEXITCODE -ne 0) { throw 'Cannot hash prospective Git input' }
if ($workingObject -ne $storedObject) { throw 'Resolve Git filters before acceptance' }
```

Resolve a difference before the run by choosing the intended line endings or
file-specific attributes. Preserve existing byte-addressed evidence rules.
After staging, compare the actual index blobs with the selected input hashes;
repeat against HEAD after commit. `git add --renormalize -- <exact-path>` applies
an intentional attribute change to an already staged file. A clean working tree
alone does not establish byte identity.
Before comparing an inventory with Git, read the tracked path/object map once
with `git ls-tree -rz HEAD` (or staged identities with `git ls-files --stage -z`).
Classify each entry: changed tracked source, unchanged baseline, or generated /
external runtime artifact. Compare changed tracked inputs to raw blobs; for an
unchanged baseline, require the same baseline/HEAD object and the existing
checkout filter. Check generated bundles and external assets against their raw
frozen sizes/hashes, recording them separately from committed sources. Rebuild
generated modules when proving their relationship to the committed sources.
Retain the per-input prospective-filter check before acceptance; classify paths
before issuing blob reads. Per-file `git show`/`rev-parse` loops add overhead
and fail on ignored runtime assets.
For new tracked validation records, run the staged diff check before the ticket commit:
an unstaged check omits new files. Preserve raw historical input snapshots;
report their existing whitespace separately from changed source/documentation
checks, with the exact snapshot-only exclusion recorded in validation.

For Node subprocesses reading a repository-wide Git index, set an explicit output
buffer large enough for the archive (T13 used 64 MiB), or stream the output.
Preserve the exact raw bytes in every validation snapshot and verify external
evidence independently of Git. Existing baseline CRLF normalization is distinct
from an input changing during acceptance. The
[integrated WMS retrospective](../validation/retrospectives/retro-wms-integrated.md)
records the failed raw-blob and ignored-build comparisons behind this procedure.


Capture a long Compose run's full console output in its project report directory
so retirement archives it. Inspect bounded tails and per-phase logs for progress,
then check the final native exit code; repeated pull-progress frames add no
validation evidence.

Capture service logs before retirement on a failed run. The T9 runner's existing
failure handler records them while preserving the original failure; use that
ordering when changing another runner. Save request IDs and available database
error/lock details with the failed phase. Retirement archives report files, not
uncaptured container logs, so diagnostics requested after deletion are lost.
Keep credentials and full container environment dumps outside reports.

An unexplained failed acceptance gate remains a failed attempt after a successful
repeat. Reproduce its reader/worker overlap in a focused run and distinguish
the gateway's admission/accounting failure from an upstream service failure.
Use status/body provenance as a clue, then confirm the cause from service logs.

## Explicit check deferrals

When the user explicitly excludes tests, record the excluded scope and proceed
with the authorized edits, build and deployment. A later request for commit/push
authorizes publication; it does not itself revoke that exclusion. Report build
diagnostics, deployment readback and untested behavior separately. Keep ticket
criteria requiring omitted checks unverified and distinguish a new follow-up
from the accepted inputs of a previously closed ticket. Archive the operational
receipt without presenting it as browser or scientific acceptance.

If the user accepts completed scenarios after a gate fails, record the
explicit decision in the ticket before closing it. Name the accepted inputs
and scenarios, the failed or omitted gate, and the supporting reports.
Retain the failed attempt and leave criteria that still require its pass
unchecked. Verify the decision, checklist and closed state on readback.
