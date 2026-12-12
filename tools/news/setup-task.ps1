# 注册「母婴资讯采集」计划任务
#
# 用法（PowerShell，不需要管理员）：
#   powershell -ExecutionPolicy Bypass -File tools\news\setup-task.ps1
#   powershell -ExecutionPolicy Bypass -File tools\news\setup-task.ps1 -Remove
#
# 默认每天 07:10 和 19:10 各跑一次。电脑关机错过的那次不会补跑 ——
# 资讯不是闹钟，晚一点没关系；但开机后如果超过 2 小时没更新，任务计划会补一次
# （-StartWhenAvailable 的效果，实测只在「错过时间不超过一天」时生效）。

param(
  [switch]$Remove,
  [string]$TaskName = "NurtureDesk-News"
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$cmd = Join-Path $here "run.cmd"

if ($Remove) {
  $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($t) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "已删除计划任务：$TaskName"
  } else {
    Write-Host "没有找到计划任务：$TaskName"
  }
  exit 0
}

if (-not (Test-Path $cmd)) {
  Write-Host "找不到 $cmd"
  exit 1
}

$action = New-ScheduledTaskAction -Execute $cmd -WorkingDirectory $here
$t1 = New-ScheduledTaskTrigger -Daily -At "07:10"
$t2 = New-ScheduledTaskTrigger -Daily -At "19:10"
$set = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 20) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger @($t1, $t2) `
  -Settings $set `
  -Description "采集母婴资讯并推送到家里的育儿工作台（tools/news）" `
  -Force | Out-Null

Write-Host "已注册计划任务：$TaskName"
Write-Host "  执行：$cmd"
Write-Host "  时间：每天 07:10、19:10"
Write-Host ""
Write-Host "立刻跑一次验证："
Write-Host "  Start-ScheduledTask -TaskName $TaskName"
Write-Host "看结果："
Write-Host "  Get-Content '$here\out\run.log' -Tail 10"
