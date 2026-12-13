param([Parameter(Mandatory=$true)][string]$TaskFile)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

function Read-TreeText($Root) {
  $parts = [System.Collections.Generic.List[string]]::new()
  $condition = [System.Windows.Automation.Condition]::TrueCondition
  $items = $Root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
  foreach ($item in $items) {
    try {
      $value = [string]$item.Current.Name
      $pattern = $null
      if ($item.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
        if ($pattern.Current.Value) { $value = [string]$pattern.Current.Value }
      } elseif ($item.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
        $text = [string]$pattern.DocumentRange.GetText(25000)
        if ($text.Trim()) { $value = $text }
      }
      if ($value -and -not $parts.Contains($value)) { $parts.Add($value) }
    } catch {}
  }
  return ($parts -join "`n")
}

function Find-Elements($Root, $Type) {
  return $Root.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $Type))
}

function Get-NewResponseText([string]$Before, [string]$Current, [string]$Prompt) {
  $remaining = $Current
  if ($Before) {
    foreach ($line in ($Before -split "`r?`n" | Where-Object { $_.Trim().Length -gt 2 })) {
      $remaining = $remaining.Replace($line, '')
    }
  }
  if ($Prompt) { $remaining = $remaining.Replace($Prompt, '') }
  return (($remaining -split "`r?`n" | Where-Object { $_.Trim() }) -join "`n").Trim()
}

try {
  $task = Get-Content -Raw -LiteralPath $TaskFile | ConvertFrom-Json
  $processName = if ($task.provider -eq 'chatgpt') { 'ChatGPT' } else { 'Antigravity' }
  $process = $null
  for ($attempt = 0; $attempt -lt 60 -and -not $process; $attempt++) {
    $process = Get-Process -Name $processName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $process) { Start-Sleep -Milliseconds 250 }
  }
  if (-not $process) { throw "$processName is not running with an open window." }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
  if ($task.provider -eq 'chatgpt') {
    $codexButton = Find-Elements $root ([System.Windows.Automation.ControlType]::Button) | Where-Object { $_.Current.Name -match '(?i)^codex$|open codex' } | Select-Object -First 1
    if (-not $codexButton) {
      $desktopText = Read-TreeText $root
      if ($desktopText -match '(?i)sign in|log in|continue with google') {
        [pscustomobject]@{ error = 'ChatGPT Desktop needs sign-in again.'; code = 'AUTH_REQUIRED' } | ConvertTo-Json -Compress
        exit 0
      }
      throw 'Could not identify the Codex view in the ChatGPT desktop app. No text was sent.'
    }
    $invokeCodex = $null
    if (-not $codexButton.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invokeCodex)) { throw 'The Codex view does not expose Accessibility Invoke. No text was sent.' }
    $invokeCodex.Invoke()
    Start-Sleep -Milliseconds 500
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
  }
  $editTypes = @([System.Windows.Automation.ControlType]::Edit, [System.Windows.Automation.ControlType]::Document)
  $edits = @()
  foreach ($type in $editTypes) { $edits += Find-Elements $root $type }
  $target = $edits | Where-Object { $_.Current.Name -match '(?i)chat|prompt|ask|message|agent|codex' } | Select-Object -First 1
  if (-not $target) {
    if ($task.provider -eq 'chatgpt' -and (Read-TreeText $root) -match '(?i)sign in|log in|continue with google') {
      [pscustomobject]@{ error = 'ChatGPT Desktop needs sign-in again.'; code = 'AUTH_REQUIRED' } | ConvertTo-Json -Compress
      exit 0
    }
    throw "Could not identify the $processName chat input in the accessibility tree. No text was sent."
  }

  $before = Read-TreeText $root
  $valuePattern = $null
  if (-not $target.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)) {
    throw "$processName chat input does not expose a direct accessibility value setter. No text was sent."
  }
  $valuePattern.SetValue([string]$task.prompt)

  $buttons = Find-Elements $root ([System.Windows.Automation.ControlType]::Button)
  $send = $buttons | Where-Object { $_.Current.Name -match '(?i)^send$|send prompt|submit|run prompt|start task' -or $_.Current.AutomationId -match '(?i)send|submit' } | Select-Object -First 1
  if (-not $send) { throw "Could not identify the $processName send button. No text was sent." }
  $invoke = $null
  if (-not $send.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
    throw "The $processName send button does not expose Accessibility Invoke. No text was sent."
  }
  $invoke.Invoke()

  $deadline = [DateTime]::UtcNow.AddMilliseconds([int]$task.timeoutMs)
  $last = ''
  $changedAt = [DateTime]::UtcNow
  while ([DateTime]::UtcNow -lt $deadline) {
    Start-Sleep -Milliseconds 250
    $current = Read-TreeText $root
    $delta = Get-NewResponseText $before $current ([string]$task.prompt)
    if ($delta -and $delta -ne $last) {
      $last = $delta
      $changedAt = [DateTime]::UtcNow
    }
    if ($last -match '(?is)(?:quota|usage|message|rate).{0,60}(?:limit|reached|exceeded|reset)|too many requests') {
      [pscustomobject]@{ error = "$processName account quota reached."; code = 'QUOTA_EXHAUSTED' } | ConvertTo-Json -Compress
      exit 0
    }
    $currentButtons = Find-Elements $root ([System.Windows.Automation.ControlType]::Button)
    $stop = $currentButtons | Where-Object { $_.Current.Name -match '(?i)stop generating|stop response|cancel generation' }
    if ($last -and -not $stop -and ([DateTime]::UtcNow - $changedAt).TotalSeconds -ge 0.9) {
      [pscustomobject]@{ text = $last } | ConvertTo-Json -Compress
      exit 0
    }
  }
  throw "$processName response timed out."
} catch {
  [pscustomobject]@{ error = $_.Exception.Message; code = 'ACCESSIBILITY_UNAVAILABLE' } | ConvertTo-Json -Compress
}
