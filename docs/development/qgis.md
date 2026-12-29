# Desktop QGIS validation

For common-WMS add/save/reopen/refresh probes, first read the
[ordinary connection procedure](../qgis.md#обычное-подключение-публичного-слоя),
which records the agreed snapshot-link contract from #105/#106.

T11 Prepare runs `node tools/check-qgis-preflight.mjs` before touching Docker.
Run the command directly for resource-free feedback while editing.
This source-only check compares the pinned renderer/Identify sizes with the
current GetMap limit and requires layout initialization plus actual viewport
assertions before Identify. The default invocation also checks the pinned T11
suite order: expanded final modes run the full suite on T5's baseline after its
restart verification and before independent WMS fixtures; Development and
unexpanded modes keep it in Complete. Source-plan drift fails for review rather
than silently skipping this check. Its negative fixtures run in local Windows/All
and manual CI. It neither imports QGIS nor proves desktop compatibility: complete
the pinned-client Development probe before freezing an expensive full gate.

For desktop QGIS or scoped WMS changes, use the two-phase
[T11 runner and desktop procedure](../qgis.md#воспроизведение-приёмки).
Its full mode includes T5 publication/restart, the T8 policy scenario and the
full suite; access-policy changes still require the complete T8 gate above.
First verify the pinned desktop client in Development. For scoped-revision
checks, select a retained revision with a small time domain while later granules
and another run exist; exercise every advertised time of that selected revision.
This checks exclusion of unrelated data without repeating the full publication
matrix at every client probe. Keep the final desktop report bound to the same
selection and input inventory as the HTTP phases.

After a pause or Docker restart between T11 phases, list containers using
`docker ps -a --filter "label=com.docker.compose.project=<project>"` before
Complete. If PostgreSQL alone is stopped, verify its project label and exact
name, start that container, and check `/health` on the recorded port. Resume
Complete with the original project, port, flags and frozen input reports.
Record the recovery in the report directory. If readiness cannot be restored,
archive and retire the attempt using the [cleanup procedure](cleanup.md#isolated-test-projects).

## Отдельная регрессия чтения каталога WMS

Запускайте этот HTTP-сценарий в Development при изменениях чтения описаний
общего WMS или закрепления слоя в GetCapabilities. Он публикует отдельную
модель `WMS112-Metadata`, временно убирает один числовой фрагмент и проверяет
HTTP 200 для обычного и закреплённого запросов, включая имя закреплённого слоя.
Используйте свежий одноразовый проект и свободный порт. Выполните команды
из корня репозитория в одной сессии PowerShell, чтобы Compose получил те же
переменные образа, отчёта, порта и часов, что и Prepare.

```powershell
$ErrorActionPreference = 'Stop'
$project = 'hmc-publication-t11-catalogue-dev'
$report = "data/reports/t11/$project"
& ./publication/run-qgis.ps1 -Project $project -Port 8112 -Phase Prepare -Development
. ./publication/process.ps1
Invoke-CheckedProcess -FilePath docker -ReportDirectory $report -Name catalogue-metadata-development -ArgumentList @(
    'compose', '--env-file', "$report/environment.env", '--project-name', $project,
    '--file', 'compose.publication.yaml', 'run', '--rm', '--env', 'T107_HTTP=1',
    '--entrypoint', 'python', 'check', '-m', 'unittest', 'discover', '-s', 'tests',
    '-p', 'test_common_wms_catalogue.py',
    '-k', 'test_capabilities_uses_catalogue_metadata_without_numeric_chunks', '-v'
)
```

Подтверждение отдельного запуска — запись `catalogue-metadata-development`
с нулевым кодом в `process-results.jsonl` и `Ran 1 test` / `OK` без пропуска
в `catalogue-metadata-development.stderr.log`. Отсутствие записи означает,
что выполнение этим отчётом не подтверждено. Штатный фильтр `-FullCatalogue`
выбирает другой сценарий. Обычная приёмка T11 идёт на своём стенде со своим
каталогом. Для этой проверки достаточно Prepare и отдельного HTTP-сценария.

Если Prepare завершился успешно, выполните [архивирование и очистку](cleanup.md#isolated-test-projects)
при любом результате HTTP-сценария. Используйте тот же `$project`. При ошибке
Prepare сам завершает очистку созданного им стенда. В этом случае проверьте
его квитанцию об удалении, если стенд успел создаться.

```powershell
& ./tools/retire-publication-project.ps1 -Project $project -ReportDirectory $report
$desktopFiles = ".scratch/hmc-meteo/$project"
Remove-Item -LiteralPath "$desktopFiles/key", "$desktopFiles/desktop.json"
```

## Desktop compatibility

For default-client compatibility, exercise a fresh connection with the ordinary
QGIS DPI mode and no URI size or operation-URL overrides. Use a canvas larger
than the advertised GetMap limit, then run the actual Identify tool on the same
layer at two available times without pinning URI time. The desktop helper now
asserts these conditions. GetFeatureInfo carries a virtual canvas that can be
larger than GetMap; compare its selected pixel against the native reference in
both CRSs, including NoData. See the [WMS compatibility acceptance](../validation/archives.md).

For agent-driven desktop work, prefer the available
[QGIS MCP connection](../qgis.md#работа-агента-через-qgis-mcp) to the running QGIS
instance. Check local availability before desktop testing. If the QGIS MCP plugin
is missing, request its installation and MCP connection setup from the user;
wait for approval before installation and its associated local QGIS/MCP setup.
For an installed but unreachable plugin, first check the running QGIS instance
and compare its actual server port/PID with the configured MCP instance. A port
mismatch is not a missing plugin; confirm the responding window before desktop
work and preserve other instances. Temporary transport helpers follow
[local-process cleanup](cleanup.md#temporary-local-processes).
Use the Python-console fallback only when the
user explicitly chooses it; continue independent work while awaiting a reply.

Before a dialog probe that requires an empty project, check the project path,
layer count and dirty state. If the current project is occupied, use a separate
pinned QGIS process with a disposable profile. Verify its PID, version and
empty project before opening the dialog. Match the temporary profile's UI
language to the existing probe selectors. Close the owned process and verify
that its profile and listener are gone after the run.

Each QGIS MCP `execute_code` call has its own namespace. For a multi-call ordinary
dialog interaction, keep the probe in a uniquely named temporary attribute on
`qgis.utils`, queue dialog actions in separate calls, and remove that attribute
with the temporary connection/layers during cleanup. This preserves UI state
without assuming Python variables survive the next tool invocation.

Queue Connect or Add once, then poll in bounded, read-only MCP calls while Qt
processes events between calls. After Connect, wait for the intended WMS Names
in the dialog tree before selecting. After Add, wait for the expected increase
in owned layer count and for every new provider to be valid. This applies to
single Add, dialog bulk Add and Browser bulk Add. On timeout, record the last
observed names and layer counts. Keep early observations separate from the
final map, Identify and legend checks.

If bulk Add through the WMS dialog or Browser creates an invalid provider, read
its QGIS network error and correlate the time with gateway receipts before
retrying. Record HTTP 429
as a public-budget observation. For the organization-profile scenario use the
ordinary `/org` connection with its test key in the request header. Verify
temporal metadata on each valid provider and remove any temporary header
configuration with the connection. Preserve the active budget settings.

For QGIS reviews, trace temporal state separately through map rendering and
identify. The renderer clones its raster pipe; setting its time does not set
the original provider's identify time. Keep both direct-provider sampling and
the same-layer Identify-tool check in the pinned
[desktop helper](../../publication/qgis_desktop.py) and check differing native
values at two available times in both supported CRSs. A valid layer or passing
HTTP test alone does not establish desktop negotiation, time discovery or legend
behavior. Use [the connection procedure](../qgis.md) for URI/header setup rather
than reconstructing it from assumed PyQGIS methods.

Treat authenticated QGIS source URIs as credentials when collecting diagnostics:
they contain HTTP headers, and provider error text can echo the complete URI.
Use a generic invalid-layer message in shared output and redact credential
values before emitting client logs. Retain keys only in the private test files
described by the connection procedure.

For external T11 evidence, archive the verified retirement directory using the
[external evidence procedure](../validation/evidence-storage.md). The working
report directory can contain `environment.env` and `t8-survivor.key`. Archive
the separately verified frozen input copy alongside the retirement archive.
