# Creates a Windows scheduled task that refreshes the dashboard twice a day (your computer's local time).
$ErrorActionPreference = 'Stop'
try {
    $repo = Split-Path -Parent $PSScriptRoot
    $bat = Join-Path $PSScriptRoot 'auto_update.bat'
    $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c ""' + $bat + '""') -WorkingDirectory $repo
    $triggers = @(
        (New-ScheduledTaskTrigger -Daily -At '08:30'),
        (New-ScheduledTaskTrigger -Daily -At '17:30')
    )
    # StartWhenAvailable: if the computer was off or asleep, run once it is back.
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)
    Register-ScheduledTask -TaskName 'NBA Props Dash update' -Action $action -Trigger $triggers -Settings $settings -Description 'Refreshes the NBA Props Dash data' -Force | Out-Null
    Start-ScheduledTask -TaskName 'NBA Props Dash update'
    Write-Host 'Automatic updates are ON: 8:30am and 5:30pm every day.'
    Write-Host 'A first update is running now. Check the site in about 10 minutes.'
    Write-Host 'If you move this folder, run this file again.'
} catch {
    Write-Host "Could not turn on automatic updates: $_"
    exit 1
}
