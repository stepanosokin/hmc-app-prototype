param(
    [ValidatePattern('^hmc-publication-t11-[a-z0-9-]+$')][string]$Project = 'hmc-publication-t11-check',
    [int]$Port = 8111,
    [ValidateSet('Prepare','Complete')][string]$Phase = 'Prepare',
    [switch]$Development,
    [switch]$SkipBuild,
    [switch]$CommonWms,
    [switch]$FullCatalogue,
    [switch]$PublicationUpdates,
    [switch]$MultiLayer
)
$ErrorActionPreference = 'Stop'
if ($FullCatalogue -and -not $CommonWms) { throw 'FullCatalogue requires CommonWms' }
if ($PublicationUpdates -and -not $CommonWms) { throw 'PublicationUpdates requires CommonWms' }
if ($MultiLayer -and -not $CommonWms) { throw 'MultiLayer requires CommonWms' }
. (Join-Path $PSScriptRoot 'process.ps1')
Set-Location (Split-Path $PSScriptRoot -Parent)
$directory = Join-Path (Get-Location) "data/reports/t11/$Project"
$environmentFile = Join-Path $directory 'environment.env'
$secretDirectory = Join-Path (Get-Location) ".scratch/hmc-meteo/$Project"
$env:T4_PORT = [string]$Port
$env:PUBLICATION_IMAGE = 'hmc-publication:t11'
$env:PUBLICATION_EVIDENCE_DIR = './data/reports/t11/' + $Project
$env:PUBLICATION_CLOCK = '2026-10-19T05:00:00Z'
$env:T6_TEST_FAULTS = '1'
$compose = @('compose','--env-file',$environmentFile,'--project-name',$Project,'--file','compose.publication.yaml')
function Check {
    param([string]$Name,[string[]]$Arguments)
    Invoke-CheckedProcess -FilePath docker -ArgumentList ($compose + $Arguments) -ReportDirectory $directory -Name $Name
}
$ownsProject = $false
$retire = $false
try {
if ($Phase -eq 'Prepare') {
    & node tools/check-qgis-preflight.mjs
    if ($LASTEXITCODE -ne 0) { throw 'QGIS preflight failed' }
    $sample = 'data/grib/ICON_EU_T_G_2026101500.grib2'
    if (-not (Test-Path -LiteralPath $sample) -or
        (Get-FileHash -Algorithm SHA256 -LiteralPath $sample).Hash -ne 'dddfd6c63ba73e5e7337c21e105f16417003429f8179a44ca58bb110cb43736a') {
        throw 'Required actual sample is unavailable or changed'
    }
    $volumes = @(& docker volume ls --filter "label=com.docker.compose.project=$Project" --quiet)
    if ($LASTEXITCODE -ne 0) { throw 'Docker unavailable' }
    if ($volumes.Count -or (Test-Path -LiteralPath $directory)) { throw 'Use a fresh project/report directory' }
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    try { $listener.Start() } finally { $listener.Stop() }
    New-Item -ItemType Directory -Force $directory,$secretDirectory | Out-Null
    $ownsProject = $true
    @{project=$Project;port=$Port;development=[bool]$Development;common_wms=[bool]$CommonWms;full_catalogue=[bool]$FullCatalogue;publication_updates=[bool]$PublicationUpdates;multilayer=[bool]$MultiLayer} | ConvertTo-Json |
        Set-Content -Encoding ascii (Join-Path $directory 'run-state.json')
    $lines = @('GEOSERVER_ADMIN_USER=t11operator')
    foreach ($name in @('POSTGRES_PASSWORD','WORKER_PASSWORD','API_PASSWORD','MOSAIC_PASSWORD','GEOSERVER_ADMIN_PASSWORD','GATEWAY_PASSWORD')) {
        $lines += $name + '=' + [guid]::NewGuid().ToString('N')
    }
    $lines | Set-Content -Encoding ascii -LiteralPath $environmentFile
    foreach ($name in @('selection.json','browser.json','comparison.json','geoserver-numeric.json')) {
        Copy-Item -LiteralPath (Join-Path 'tests/fixtures/publication/tile-engine' $name) -Destination $directory
    }
    if (-not $SkipBuild) { Check build @('build','worker') }
    Check types @('run','--rm','typecheck')
    Check inputs-start @('run','--rm','--volume',"$((Get-Location).Path):/workspace:ro",'--entrypoint','python','check',
        '-m','publication.verify_recovery','--inputs','/workspace','--base-commit',(& git rev-parse HEAD).Trim(),'--clock',$env:PUBLICATION_CLOCK)
    Copy-Item (Join-Path $directory 'inputs.json') (Join-Path $directory 'inputs-start.json')
    Check services @('up','--detach','db','api','gateway','geoserver')
    Check assets @('run','--rm','init-assets')
    Check readiness @('run','--rm','--entrypoint','python','check','-m','publication.verify_revisions','--ready-only')
    Check migrate @('run','--rm','worker','once','--migrate')
    Check access-migrate @('run','--rm','--entrypoint','python','worker','-m','publication.access','migrate')
    Check seed-submit @('run','--rm','worker','submit','--clock',$env:PUBLICATION_CLOCK,'--hours','1')
    Check seed-publish @('run','--rm','worker','once')
    Check sanitized-service-failure @('run','--rm','--env','T4_HTTP=1','--entrypoint','python','check',
        '-m','unittest','discover','-s','tests','-p','test_publication_http.py','-k','sanitized_service_failure','-v')
    if ($Development) {
        Check submit @('run','--rm','worker','submit','--clock',$env:PUBLICATION_CLOCK,'--hours','1,3')
        Check publish @('run','--rm','worker','once')
    } else {
        Check t5 @('run','--rm','--env','T5_HTTP=1','--entrypoint','python','check','-m','unittest','discover','-s','tests','-p','test_publication_revisions.py','-v')
    }
    Check wms @('run','--rm','--env','T11_HTTP=1','--entrypoint','python','check','-m','unittest','discover','-s','tests','-p','test_publication_qgis.py','-v')
    if ($CommonWms) {
        Check common-wms @('run','--rm','--env','T11_HTTP=1','--entrypoint','python','check','-m','unittest','discover','-s','tests','-p','test_common_wms.py','-v')
        foreach ($selection in $(if ($MultiLayer) { @() } else { @('test_b_wms','test_c_wms') })) {
            Check $selection @('run','--rm','--env','T9_HTTP=1','--env','T106_WMS=1','--entrypoint','python','check','-m','unittest','discover','-s','tests','-p','test_publication_budgets.py','-k',$selection,'-v')
        }
    }
    Check access-regression @('run','--rm','--env','T8_HTTP=1','--entrypoint','python','check',
        '-m','unittest','discover','-s','tests','-p','test_publication_access.py','-k','policies','-v')
    if ($FullCatalogue -or $PublicationUpdates -or $MultiLayer) {
        if (-not $Development) {
            # T5's exact catalogue baseline precedes the independent models
            # below. Keep its full restart comparison on that unchanged set.
            Check t5-restart @('restart','api','gateway','geoserver')
            Check t5-restart-readiness @('run','--rm','--entrypoint','python','check','-m','publication.verify_revisions','--ready-only')
            Check t5-restart-verification @('run','--rm','--entrypoint','python','check','-m','publication.verify_revisions')
            # The numerical hierarchy regression follows every /ogc link on
            # T5's baseline. Combining all independent WMS fixtures can exceed
            # its unchanged public response budget; test those fixtures below.
            Check full-suite @('run','--rm','--env','T4_HTTP=1','check')
        }
    }
    if ($FullCatalogue) {
        Check full-catalogue @('run','--rm','--env','T107_HTTP=1','--entrypoint','python','check',
            '-m','unittest','discover','-s','tests','-p','test_common_wms_catalogue.py','-k','full_catalogue','-v')
    }
    if ($PublicationUpdates) {
        Check publication-updates @('run','--rm','--env','T108_HTTP=1','--entrypoint','python','check',
            '-m','unittest','discover','-s','tests','-p','test_common_wms_updates.py','-k','model_updates','-k','withdrawn_latest','-v')
        Check desktop-updates-seed @('run','--rm','--env','PYTHONPATH=/app','--entrypoint','python','check','tests/test_common_wms_updates.py','desktop-seed')
    }
    if ($MultiLayer) {
        Check multilayer @('run','--rm','--env','T109_HTTP=1','--entrypoint','python','check',
            '-m','unittest','discover','-s','tests','-p','test_common_wms_multilayer.py','-v')
        foreach ($selection in @('test_b_wms','test_c_wms','test_d_wms')) {
            Check ("multilayer-" + $selection) @('run','--rm','--env','T9_HTTP=1','--env','T109_WMS=1','--entrypoint','python','check',
                '-m','unittest','discover','-s','tests','-p','test_publication_budgets.py','-k',$selection,'-v')
        }
    }
    Check desktop-key @('run','--rm','--volume',"${secretDirectory}:/secrets",'--entrypoint','python','worker',
        '-m','publication.access','create','--organization','t11-desktop','--profile','all','--out','/secrets/key')
    @{base="http://127.0.0.1:$Port"; key_file=(Join-Path $secretDirectory 'key'); report_directory=$directory} |
        ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $secretDirectory 'desktop.json')
    Write-Output "Desktop gate pending. Run publication/qgis_desktop.py in QGIS with config: $secretDirectory/desktop.json"
} else {
    $state = Get-Content -Raw (Join-Path $directory 'run-state.json') | ConvertFrom-Json
    if ($state.project -ne $Project -or $state.port -ne $Port -or $state.development -ne [bool]$Development -or [bool]$state.common_wms -ne [bool]$CommonWms -or [bool]$state.full_catalogue -ne [bool]$FullCatalogue -or [bool]$state.publication_updates -ne [bool]$PublicationUpdates -or [bool]$state.multilayer -ne [bool]$MultiLayer) {
        throw 'Complete must use the original project, port and mode'
    }
    $ownsProject = $true
    $desktop = Get-Content -Raw -Encoding UTF8 (Join-Path $directory 't11-desktop.json') | ConvertFrom-Json
    if ($desktop.status -ne 'passed' -or $desktop.qgis_version -ne '3.44.11-Solothurn') { throw 'Desktop gate has not passed on pinned QGIS' }
    if ($desktop.input_inventory_sha256 -ne (Get-FileHash -Algorithm SHA256 (Join-Path $directory 'inputs-start.json')).Hash) {
        throw 'Desktop evidence belongs to different validated inputs'
    }
    $coldMatrix = Get-Content -Raw -Encoding UTF8 (Join-Path $directory 't11-cold-matrix.json') | ConvertFrom-Json
    if ($coldMatrix.status -ne 'passed' -or $coldMatrix.cases -ne 48 -or
        $coldMatrix.input_inventory_sha256 -ne $desktop.input_inventory_sha256 -or
        -not $desktop.negative_fragment_rejected) { throw 'Cold WMS coverage matrix has not passed on the frozen inputs' }
    $http = Get-Content -Raw -Encoding UTF8 (Join-Path $directory 't11-http.json') | ConvertFrom-Json
    if ($desktop.selected.selection -ne $http.selection.selection) { throw 'Desktop evidence belongs to another selection' }
    if ($CommonWms) {
        $commonDesktop = Get-Content -Raw -Encoding UTF8 (Join-Path $directory 'common-desktop.json') | ConvertFrom-Json
        if ($commonDesktop.status -ne 'passed' -or $commonDesktop.qgis_version -ne '3.44.11-Solothurn' -or
            $commonDesktop.input_inventory_sha256 -ne $desktop.input_inventory_sha256) { throw 'Ordinary common-WMS desktop gate has not passed on frozen inputs' }
        if ($FullCatalogue -and -not $commonDesktop.full_catalogue) { throw 'Ordinary full-catalogue desktop gate is required' }
    }
    if ($PublicationUpdates) {
        $updates = Get-Content -Raw -Encoding UTF8 (Join-Path $directory 'common-updates-desktop.json') | ConvertFrom-Json
        if ($updates.status -ne 'passed' -or $updates.input_inventory_sha256 -ne $desktop.input_inventory_sha256 -or
            $updates.qgis_version -ne '3.44.11-Solothurn') { throw 'Publication update desktop gate is required on frozen inputs' }
    }
    if ($MultiLayer) {
        $multiDesktop = Get-Content -Raw -Encoding UTF8 (Join-Path $directory 'common-multilayer-desktop.json') | ConvertFrom-Json
        if ($multiDesktop.status -ne 'passed' -or $multiDesktop.input_inventory_sha256 -ne $desktop.input_inventory_sha256 -or
            $multiDesktop.qgis_version -ne '3.44.11-Solothurn') { throw 'Multilayer desktop gate is required on frozen inputs' }
    }
    $httpReports = @('t11-http')
    if ($CommonWms) { $httpReports += 'common-wms-numerical' }
    if ($MultiLayer) { $httpReports += 'common-multilayer-values' }
    foreach ($report in $httpReports) {
        # Preserve the first phase byte for byte without overwriting an earlier copy.
        [IO.File]::Copy((Join-Path $directory "$report.json"), (Join-Path $directory "$report.prepare.json"))
    }
    Check restart @('restart','api','gateway','geoserver')
    Check restart-readiness @('run','--rm','--entrypoint','python','check','-m','publication.verify_revisions','--ready-only')
    if ($FullCatalogue) {
        foreach ($damage in @('unrelated_batch_damage','test_map_rejects')) {
            Check ("field-damage-$damage") @('run','--rm','--env','T107_HTTP=1','--env','T107_RESTART=1','--entrypoint','python','check',
                '-m','unittest','discover','-s','tests','-p','test_common_wms_catalogue.py','-k',$damage,'-v')
        }
    }
    if (-not $Development -and -not $FullCatalogue -and -not $PublicationUpdates -and -not $MultiLayer) {
        Check t5-restart @('run','--rm','--entrypoint','python','check','-m','publication.verify_revisions')
    }
    Check wms-restart @('run','--rm','--env','T11_HTTP=1','--entrypoint','python','check','-m','unittest','discover','-s','tests','-p','test_publication_qgis.py','-v')
    $restartedHttp = Get-Content -Raw -Encoding UTF8 (Join-Path $directory 't11-http.json') | ConvertFrom-Json
    if ($restartedHttp.selection.selection -ne $http.selection.selection) { throw 'Scoped WMS selection changed after restart' }
    if ($Development -or (-not $FullCatalogue -and -not $PublicationUpdates -and -not $MultiLayer)) {
        Check full-suite @('run','--rm','--env','T4_HTTP=1','check')
    }
    Check runtime @('run','--rm','--entrypoint','python','check','-m','publication.runtime')
    if ($CommonWms) {
        Check common-wms-restart @('run','--rm','--env','T11_HTTP=1','--entrypoint','python','check','-m','unittest','discover','-s','tests','-p','test_common_wms.py','-v')
        if ($MultiLayer) {
            Check multilayer-restart @('run','--rm','--env','T109_HTTP=1','--entrypoint','python','check',
                '-m','unittest','discover','-s','tests','-p','test_common_wms_multilayer.py','-k','numerical_metadata','-v')
        }
        if ($FullCatalogue) {
            Check full-catalogue-restart @('run','--rm','--env','T107_HTTP=1','--env','T107_RESTART=1','--entrypoint','python','check',
                '-m','unittest','discover','-s','tests','-p','test_common_wms_catalogue.py','-k','restart','-v')
        }
        Check common-wms-lifecycle @('run','--rm','--env','T11_HTTP=1','--env','T106_LIFECYCLE=1','--entrypoint','python','check','-m','unittest','discover','-s','tests','-p','test_common_wms.py','-k','retained_catalogue','-v')
    }
    if ($PublicationUpdates) {
        Check publication-updates-withdrawal @('run','--rm','--env','T108_HTTP=1','--entrypoint','python','check',
            '-m','unittest','discover','-s','tests','-p','test_common_wms_updates.py','-k','partial_withdrawal','-v')
    }
    Check service-logs @('logs','--no-color','api','gateway','geoserver','db') | Out-Null
    $base = (Get-Content -Raw (Join-Path $directory 'inputs-start.json') | ConvertFrom-Json).base_commit
    Check inputs-end @('run','--rm','--volume',"$((Get-Location).Path):/workspace:ro",'--entrypoint','python','check',
        '-m','publication.verify_recovery','--inputs','/workspace','--base-commit',$base,'--clock',$env:PUBLICATION_CLOCK)
    if ((Get-FileHash (Join-Path $directory 'inputs-start.json')).Hash -ne (Get-FileHash (Join-Path $directory 'inputs.json')).Hash) {
        throw 'Validated inputs changed; archive as development and rerun in a fresh project'
    }
    @{status='passed';development=[bool]$Development} | ConvertTo-Json |
        Set-Content -Encoding ascii (Join-Path $directory 'gate.json')
    $retire = $true
    Write-Output 'T11 service and desktop checks passed.'
}
} catch {
    $originalFailure = $_
    if ($ownsProject) {
        @{status='failed';error=$_.Exception.Message} | ConvertTo-Json |
            Set-Content -Encoding ascii (Join-Path $directory 'gate.json')
        try { Check failure-service-logs @('logs','--no-color','api','gateway','geoserver','db') | Out-Null }
        catch { Write-Warning 'Cannot collect service logs; preserving original failure.' }
        $retire = $true
    }
    throw $originalFailure
} finally {
    if ($retire) {
        & (Join-Path (Get-Location) 'tools/retire-publication-project.ps1') -Project $Project -ReportDirectory "data/reports/t11/$Project"
        if (Test-Path -LiteralPath (Join-Path $secretDirectory 'key')) {
            Remove-Item -LiteralPath (Join-Path $secretDirectory 'key')
        }
    }
}
