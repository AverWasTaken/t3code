# ends everything Peeps Dev has running from its own folder.
param([Parameter(Mandatory)][string]$Root, [int]$Except = 0)
. (Join-Path $PSScriptRoot 'common.ps1')
Stop-PeepsDevProcesses $Root @($Except)
