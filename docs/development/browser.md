# Browser prototypes

For programmatic select changes, use `tools/viewer-select-option.mjs` and run
`tools/test-viewer-select-option.mjs` before a browser attempt. It verifies the
requested option exists and the assignment is accepted before emitting change;
the time control accepts an index. Keep the observed field/valid-time assertion
after the event: a successful assignment alone does not establish a completed load.

For a missing feature on a named running viewer, first run
`node tools/check-viewer-runtime.mjs http://127.0.0.1:8140` with that stand's port.
It compiles current sources into memory and compares all served module bytes,
including workers, without changing the stand. A frozen fixture's browser pass
does not establish which JavaScript the running stand serves. For an approved
update, follow [the administrator procedure](../../ADMIN.md#обновление-кода-просмотрщика),
then use `tools/check-live-contours.mjs` for the actual isoline regression.
Run browser probes against a shared live stand sequentially: concurrent field
loads can exhaust request limits. Keep HTTP 429 attempts and repeat after the
budget recovers; retain the stand's limits. Start diagnostics with
`node tools/validation-summary.mjs <report>` to distinguish missing runtime from
an unloaded field and read HTTP status counts without dumping response URLs.

For production display-projection changes, run
`node --test viewer/test-projection-controls.mjs` before provisioning T13.
The service runner also executes this preflight before Docker inventory;
the existing viewer test glob covers it in local/manual CI.
It checks the selector, supported mode union, explicit initial mode and compact
label, including labels damaged by shell encoding. GPU/PROJ acceptance remains separate.

## Wind particles

For particle placement, lifetime, opacity or density changes, inspect
`viewer/wind.ts` and distinguish particle lifetime from trail decay. Review
initial placement, respawn and initial age together: shared coordinate/index
sequences can form bands, and correlated ages can turn them into visible waves.
Describe uniformity as equal birth probability per valid screen area; wind
advection can still change local density. Compare a named reference site's
current animation code separately from its palettes or historical repository.

When checks are authorized, inspect several animation frames after initial load,
respawn and a view change, including partial coverage and NoData. Review spatial
patterns on a constant-wind fixture as well as actual data; correct U/V direction,
particle counts and successful compilation do not establish spatial uniformity.
Use the existing Viewer test entry point for a future deterministic distribution
regression with a fixed random seed and positive/negative placement controls.
Such a regression is still deferred; existing wind tests cover sampling, pairing,
values and rotation. Follow [explicit check deferrals](acceptance.md#explicit-check-deferrals)
when the user requests no tests.

The wind trail lifecycle pixel regression is in
`tools/viewer-wind-particle-fixtures.mjs`, called by `tools/check-wind-overlay.mjs`.
It covers particle removal, respawn, pause, bounded history and constant-wind
frames in a real Canvas. It supplements the actual-source browser matrix;
it does not establish physical-device acceptance or statistical uniformity.

## Other browser changes

For the contour runners, agree the primary model and required modes before
provisioning. Use `node tools/check-contour-cancel.mjs <fresh-report-dir> chrome`
for cancellation on a forecast-time change and
`node tools/check-contours.mjs <fresh-report-dir> chrome --focused --skip-tour`
for focused pressure rendering. For both runners, point `HMC_WIND_GATEWAY` at
the isolated publication gateway and use a fresh child of `data/reports/contours74`
for the report. Before running the full field tour on a multi-model catalogue,
compare the background field left by each leg with the next model's fields.
The Viewer clears the background when the next model lacks a matching field.
A tour that expects a rendered background must select an available field
before waiting for the frame. On a model-switch timeout, compare the selected
model and `failure_state.time_state` with the last displayed field and the
frozen catalogue. Start with one unchanged baseline browser on those inputs
before allocating time to a paired matrix. See the [#117 retrospective](../validation/retrospectives/retro-contour-browser-runner-117.md).

For independent background/isolines and two-row point comparison, use
`node tools/check-contours.mjs <fresh-report-dir> chrome --independent-layers --point-comparison`.
Use the browser and viewports agreed for the ticket. Before starting the browser, inspect
`/api/v1/catalogue?view=compact` on that gateway. The comparison fixture needs
one revision containing surface temperature at four consecutive times and
surface pressure at the first, third and fourth. Confirm the 2 m temperature,
the 10 m wind pair and the 100 m wind speed used for the disabled-option check.
Verify both native point readings and capture the curves in the desktop card
and in the scrolled mobile drawer. The
[fixture and verification record](../validation/point-comparison-116.md)
names the archived preparation scripts and GRIB hashes.

Point-series / popup-chart changes: the focused gate is the T27 runner
`tools/run-weather-viewer.ps1 -PointSeries -Offline` (add `-WithEdge`; `T13_FOCUSED=1`
keeps desktop to one viewport); see [viewer/README.md](../../viewer/README.md) for the
scenario matrix. The runner runs `checkSourceSettings` before the point-series
scenario, so a WMS-link assertion failure there blocks it. The point chart has two
copies — `#pointContent` (desktop card) and `#mobilePoint` (drawer); `renderPoint`
(`viewer/main.ts`) skips rebuilding a hidden `mobilePoint` and refreshes it once in
`openDrawer(pointMode)`, so verify both copies' final DOM. `PointChart` caches each
wind symbol by time and rebuilds it only when speed/direction changes; `evidence()`
exposes `barb_builds`/`barb_reuses`, and `viewer-wind-fixtures.mjs` checks reuse,
repositioning and calm symbols. It also caches the SVG box until resize, scroll
or a new hover invalidates it and coalesces pointer tooltip updates per frame;
`evidence()` exposes `pointer_events`/`pointer_rect_reads`/`pointer_describes`,
asserted by `viewer-point-series.mjs`. Map picks in the point runners use the
projection-aware `nativePointPixel`/`geographicPointPixel`; fixed Mercator
coordinates miss on LAEA or behind landscape panels, and
`tools/test-viewer-map-picks.mjs` rejects hand-rolled Mercator picks in those
runners. `check-wind-overlay.mjs` accepts `chrome`/`edge`;
set `HMC_WIND_BROWSER` when Chrome is not at
`C:\Program Files\Google\Chrome\Application` (unified resolution is #91). Its
`--fixtures-only` summary reports `fixture_checks`/`total_checks` separately from
live `checks`; `validation-summary.mjs` exposes the same groups. Run the T27
matrix on the stack seeded by `run-weather-viewer.ps1`. Use the
[live update checks](live-update.md#http-и-ресурсы) for deployment smoke checks
on an existing stand.

When T27 fails before the browser matrix is trustworthy, rerun the runner with
`-KeepStack`: it prints the viewer/gateway URLs and leaves the seeded stack in
place instead of retiring it. Iterate with `node tools/check-weather-viewer.mjs`
and a fresh `T13_REPORT_DIRECTORY` (`T13_VIEWER`, `T13_BROWSER`,
`T13_FOCUSED=1`, `T27_POINT_SERIES=1`), then retire explicitly with
`tools/retire-publication-project.ps1`. Use the
[bounded process output](acceptance.md) for Compose and GeoServer logs.

For an intermittent Chrome CDP interception failure on a frozen stand, keep
the failed report and check its browser cleanup. A retained stand can be reused
once its source and runtime hashes, image, publication and configuration match
the recorded inputs. Rerun the complete selected browser matrix with a new
profile and report directory, keeping its original network restrictions. Use
the passing report for the subsequent comparisons and finalize the service
checks and retirement. A failure from the offline interception check leaves the
browser attempt failed even if its last viewport completed all assertions.

For forecast-series timing comparisons, run
[`tools/check-weather-viewer.mjs`](../../tools/check-weather-viewer.mjs)
with `T13_FOCUSED=1`, `T114_POINT_BENCHMARK=before` or `after`,
and `T114_WIND=1` for the combined series. Use `T114_MODEL` when selecting
one model from several publications. Serve the baseline
and candidate builds on the same isolated gateway and verify their served bytes
and configuration. Compare the same publication, field and point. Record the
conditions of the first and repeated click, the request count, the first visible
value and the complete graph with any requested wind symbols. Before ingesting
a new long fixture, check both storage reservation and the worker's wall-clock
budget for the full message count, including any derived fields. If using
separate fixtures for length and real U/V, record the scope and reason.

Projection dependencies: `viewer/geometry.js` registers the map CRS;
`native-layer.js` implements GPU inverse geometry; `local-context.js` projects
the basemap; `main.ts` handles coverage, visibility, fitting and picking;
`wind.ts` projects vectors. Trace both the browser collector and its independent
checker when adding a mode. Use `nativePointPixel` in `tools/viewer-fields.mjs`
for test input in the current mode; an initial-Mercator assumption is obsolete.
For a fixed custom LAEA definition in proj4js, retain explicit `x_0`/`y_0` and
check finite coordinates before dispatching a CDP click.

For the approved T22 visual baseline, start with the
[opening instructions](../prototypes/weather-map.README.md) and
[acceptance record](../validation/archives.md). Its existing browser runner drives
visible controls, records input hashes/screenshots and verifies browser cleanup.
New runs write to ignored reports; select a fresh `T22_REPORT_DIRECTORY` per
attempt. Keep the accepted archive unchanged. Real Compose/GPU/QGIS gates remain
separate from this mockup's demonstration data and emulated mobile viewport.

Define timing boundaries before the first performance probe. A full-page cold
show starts at navigation time origin and includes local scripts, workers,
metadata/field I/O, shader compilation and uploads through the first complete
field render. Record cache reset scope; keep field-load and warm-switch timings
separate. Profile a missed budget before changing execution mechanisms.

For T23 interaction work, start with the [diagnosis](../validation/archives.md)
and [accepted implementation](../validation/archives.md). Prove
continuous rotation on the same Map before timing it; a flat-camera jump or a
new view after pointerup measures a different operation. Before freezing desktop
and mobile inputs, exercise a real click/tap, drag and pinch through the actual
input driver. Record requested and observed DOM coordinates separately and keep
the independent geometry/numerical tolerances fixed. Inspect full-page mobile
screenshots as well as the GPU canvas.

For Android native controls, wait for the observed DOM click or resulting control
state after touch release. Pointerdown/up alone and a fixed delay do not establish
that Chrome dispatched its compatibility click. T13's
[physical runner](../../tools/check-weather-viewer.mjs) records actual targets
and waits for click before opening the native select dialog; reuse that input
path before a full device run.
For a native range, observe trusted `input`/`change` and the resulting value;
Chrome may commit the value without a compatibility click. Exercise the range
followed by the next button/select on the same device: the current driver uses
`Input.synthesizeTapGesture` for taps and waits for the observed control result.
For a native select, match Android `CheckedTextView`/`RadioButton` options,
then wait for both the completing click and the DOM selected index. Record
visual viewport width/offset before repeated mode changes: offscreen map labels
can expand a phone viewport and make otherwise correct touch coordinates miss.
Use `-Updates -UpdatesOnly` for the T15 update/failure scenario before the full
`-Navigation -Updates` gate; see the [T15 retrospective](../validation/retrospectives/retro-t15.md).
If pointerdown/up arrive but the click does not, retain the failed attempt and
probe the same control on the same device before replaying the full gate.
A successful replay does not establish the cause or a fix for the missed click.

For runtime network isolation, first exercise page, dedicated-worker and nested
worker requests with the installed browser/CDP version, before allocating the
full Compose gate. Worker targets may reject the Fetch domain; the existing
[page interceptor](../../tools/viewer-network.mjs) checks all three blocked probes
with cache disabled and service workers bypassed. A rejected fetch alone does
not prove interception: retain the exact blocked URLs and fail on any attempted
public application dependency. Use `-Offline` with the full viewer gate.
For browser retirement, a Windows `taskkill /T` warning can reflect a child-exit
race. Always run the independent profile-specific process inventory; only a
successful zero-process inventory establishes retirement.

Before declaring a browser unavailable, check its installed executable/version,
including both Program Files locations on Windows. For physical-device checks,
confirm reachability from the device before allocating a long acceptance run.
Wireless Android pairing, its isolated ADB server/mappings and any task-created
host keys need explicit ownership records and final cleanup; retain the user's
confirmation of unpairing. Match the required platform matrix to the ticket;
record an explicit user deferral separately from a passing platform result.

For production run/time checks, start with `-Navigation -NavigationOnly` in the
[viewer runner](../../viewer/README.md) before the complete browser gate.
The run list includes several publication revisions: find the intended run and
revision by identity, then observe the resulting controls and drawer visibility.
A run change can already close the drawer. For controlled races, observe the
held/released completion and deletion of the exact old texture; an accumulated
deletion count does not establish that this selection was retired. Capture the
reviewed prototype's visible transitions and source hash with the existing
[navigation scenario](../../tools/viewer-navigation.mjs).
Before this first Development run, apply the [input-freeze procedure](acceptance.md)
and wait for retirement before editing captured bind-mounted inputs.

For shared-WMS source settings, first exercise the focused `T107_CATALOGUE=1`
branch in [the viewer checker](../../tools/check-weather-viewer.mjs): select each
intended field/run through visible controls, observe drawer closure, reopen it,
and compare both copy controls with the catalogue's exact model/layer title.
Wait for the selected field's ready state before the next request. If a shared
public budget returns 429, inspect the gateway's admission reason and concurrent
overlay loading before changing deadlines or limits. The catalogue-only scenario
can turn wind off through its visible control; full wind coverage remains in
the ordinary browser matrix.

For a short-landscape run selector covered by a publication notice, open settings
before dismissing the visible notice and selecting the run. The forecast panel
can hide that notice through CSS while its `hidden` property remains false.
Observe the actual visible/hit-tested control at each step; a DOM flag alone
does not establish clickability. Recheck both portrait and landscape after
changing this sequence. See the [integrated WMS retrospective](../validation/retrospectives/retro-wms-integrated.md).

For time-switch changes, run `-TimeSwitch -TimeSwitchOnly` on each required
platform first; status-layout fixes can use `-TimeStatusOnly` with those flags.
Inspect the focused full-page phone screenshots before freezing the full gate.
Exercise loading/error with a retained point outside the projection, the timeline
collapsed, and both fonts: a correct DOM message can still be covered by a button.
The [T25 retrospective](../validation/retrospectives/retro-t25.md) links the failure and the focused
rectangle/screenshot checks.

Inspect screenshots as well as assertions before requesting visual approval.
Include the smallest supported viewport, both font choices and every basemap;
check close controls, footer overlap, label outlines and text contrast. If a
browser assertion fails, capture its actual value before changing the input
driver: T22's Kelvin failure was rounding, while its later mobile selection
failure came from a sticky control covering the click target. The existing
runner scrolls controls to the centre of their panel.

For responsive layout changes, run the focused interaction matrix before the
full browser gate: portrait and short landscape, both sides of width breakpoints,
each expanded group, point-to-controls transitions and rotation with selection
preserved. Use `--projections --landscape-only` for the T24 layout regression;
a focused report remains development evidence. Closed `details` descendants can
retain layout rectangles: combine `checkVisibility()` with rectangle intersection
checks. Compare the actual drawer DOM visibility with the retained selection.
The T24 archive check in CI requires full acceptance scope, all five landscape
sizes and the recorded collapse/point/rotation interactions for both browsers.

After visual approval, record it in the concept and keep runtime inputs fixed.
Documentation-only completion changes need hash verification and documentation
checks; repeat the browser suite when a recorded runtime input changes. During
review, verify default run/time selection against the interaction contract as
well as the layout. The existing CI evidence checker verifies T22 archive bytes,
passing report/cleanup and recorded input identities. External input references
in its historical index belong to the accepted revision, not future workspace
contents; their recorded identities must agree with the selected report.
