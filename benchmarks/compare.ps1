param(
  [Parameter(Mandatory=$true)][string]$Baseline,
  [Parameter(Mandatory=$true)][string]$Optimized
)
$ErrorActionPreference = 'Stop'
$paths = @{
    baseline = (Resolve-Path -LiteralPath $Baseline).Path
    optimized = (Resolve-Path -LiteralPath $Optimized).Path
}
foreach ($workload in 'integer','float') {
    $source = Join-Path $PSScriptRoot "$workload.taas"
    $times = @{baseline = @(); optimized = @()}
    $output = @{}
    for ($i = 0; $i -lt 7; $i++) {
        $order = if ($i % 2 -eq 0) { @('baseline','optimized') } else { @('optimized','baseline') }
        foreach ($kind in $order) {
            $sw = [Diagnostics.Stopwatch]::StartNew()
            $value = & ($paths[$kind]) $source
            if ($LASTEXITCODE -ne 0) { throw "$kind failed" }
            $sw.Stop()
            $times[$kind] += $sw.Elapsed.TotalMilliseconds
            $output[$kind] = ($value -join "\n")
        }
        if ($output.baseline -ne $output.optimized) { throw 'Output mismatch' }
    }
    $a = ($times.baseline | Sort-Object)[3]
    $b = ($times.optimized | Sort-Object)[3]
    [pscustomobject]@{
        Workload=$workload; Result=$output.baseline;
        Baseline_ms=$a; Optimized_ms=$b; Speedup=$a/$b
    }
}
