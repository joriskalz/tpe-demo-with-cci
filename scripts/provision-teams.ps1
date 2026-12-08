# Run in a Teams PowerShell session signed into the demo tenant.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][guid]$TenantId,
    [Parameter(Mandatory)][guid]$BotAppId,
    [Parameter(Mandatory)][guid]$AcsResourceId,
    [Parameter(Mandatory)][string]$ResourceAccountUpn,
    [Parameter(Mandatory)][string]$ServiceNumber
)
$ErrorActionPreference = 'Stop'
if ((Get-CsTenant).TenantId -ne $TenantId) { throw 'Unexpected Teams tenant.' }
if ($ServiceNumber -notmatch '^\+[1-9]\d{1,14}$') { throw 'Expected an international E.164 service number.' }
$number = Get-CsPhoneNumberAssignment -TelephoneNumber $ServiceNumber
if (!$number -or $number.NumberType -ne 'CallingPlan' -or $number.Capability -notcontains 'VoiceApplicationAssignment') {
    throw 'Expected a Calling Plan service number.'
}
$ra = Get-CsOnlineApplicationInstance -Identity $ResourceAccountUpn -ErrorAction SilentlyContinue
if (!$ra) {
    if ($number.PstnAssignmentStatus -ne 'Unassigned') { throw 'The number is already assigned.' }
    $ra = New-CsOnlineApplicationInstance -UserPrincipalName $ResourceAccountUpn -DisplayName 'TPE CCI Service' -ApplicationId $BotAppId
}
if (!$ra.ObjectId) { throw 'Await Teams resource account provisioning, then rerun.' }
if ($ra.ApplicationId -ne $BotAppId) { throw 'The existing account belongs to a different bot.' }
if ($ra.AcsResourceId -and $ra.AcsResourceId -ne $AcsResourceId) { throw 'The account references another ACS resource.' }
if ($ra.AcsResourceId -ne $AcsResourceId) {
    Set-CsOnlineApplicationInstance -Identity $ra.ObjectId -ApplicationId $BotAppId -AcsResourceId $AcsResourceId
    Sync-CsOnlineApplicationInstance -ObjectId $ra.ObjectId -ApplicationId $BotAppId
}
if ($number.PstnAssignmentStatus -eq 'Unassigned') {
    Set-CsPhoneNumberAssignment -Identity $ra.ObjectId -PhoneNumber $ServiceNumber -PhoneNumberType CallingPlan
} elseif ($number.AssignedPstnTargetId -ne $ra.ObjectId) {
    throw 'The number belongs to a different account.'
}
Get-CsPhoneNumberAssignment -TelephoneNumber $ServiceNumber | Select-Object TelephoneNumber,PstnAssignmentStatus,AssignedPstnTargetId
