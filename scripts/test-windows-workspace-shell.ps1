param([string]$HelperPath = "$PSScriptRoot/../release/app/dist/native/windows/workspace-shell.exe")
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $HelperPath).Path
$scratch = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixture = Join-Path $scratch ('chatbox-native-shell-test-' + [guid]::NewGuid().ToString('N'))
$work = Join-Path $fixture 'project with spaces'
$allowed = Join-Path $fixture 'other project'
$private = Join-Path $work '.chatbox'
$outside = Join-Path $fixture 'outside.txt'

function Get-WorkspaceAclState([string]$Path) {
    $acl = Get-Acl -LiteralPath $Path
    $sid = [Security.Principal.SecurityIdentifier]
    $entries = $acl.GetAccessRules($true,$true,$sid) | ForEach-Object {
        "$($_.IdentityReference.Value)|$($_.AccessControlType)|$($_.FileSystemRights)|$($_.InheritanceFlags)|$($_.PropagationFlags)|$($_.IsInherited)"
    }
    # Windows Server can reserialize equivalent auto-inheritance flags when
    # rebuilding the DACL. Check the rules, owner, group and inheritance policy.
    $identity = @($acl.GetOwner($sid).Value, $acl.GetGroup($sid).Value, $acl.AreAccessRulesProtected)
    return ($identity + @($entries | Sort-Object)) -join [Environment]::NewLine
}

function Start-WorkspaceShell([string]$Command) {
    $start = [Diagnostics.ProcessStartInfo]::new($exe)
    $start.ArgumentList.Add($work)
    $start.ArgumentList.Add($allowed)
    $start.UseShellExecute = $false
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.Environment['CHATBOX_WORKSPACE_BROKER_TRACE'] = '1'
    $child = [Diagnostics.Process]::Start($start)
    $child.StandardInput.WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Command)))
    $child.StandardInput.Flush()
    return $child
}

try {
    New-Item -ItemType Directory -Force -Path $work,$allowed,$private | Out-Null
    [IO.File]::WriteAllText($outside, 'outside')
    [IO.File]::WriteAllText((Join-Path $private 'data.txt'), 'private')
    $originalPermissions = Get-WorkspaceAclState $work
    $originalReservedPermissions = Get-WorkspaceAclState $private
    $code = @'
[IO.File]::WriteAllText('output.txt','inside')
if ([IO.File]::ReadAllText('output.txt') -ne 'inside') { throw 'New workspace output is not readable' }
[IO.File]::WriteAllText((Join-Path $env:CHATBOX_EXTRA_1 'written.txt'),'granted')
if ((Get-Content -LiteralPath Extra1:\written.txt) -ne 'granted') { throw 'Extra folder shell drive is unavailable' }
foreach($target in @('..\outside.txt','.chatbox\data.txt')){
    try { [void][IO.File]::ReadAllText($target); throw ("Sandbox allowed reading " + $target) }
    catch [System.UnauthorizedAccessException] {}
    try { [IO.File]::WriteAllText($target,'bad'); throw ("Sandbox allowed writing " + $target) }
    catch [System.UnauthorizedAccessException] {}
}
Write-Output 'WORKSPACE TEST PASSED'
'@
    $child = Start-WorkspaceShell $code
    $output = $child.StandardOutput.ReadToEndAsync()
    $errors = $child.StandardError.ReadToEndAsync()
    if (!$child.WaitForExit(75000)) {
        $child.StandardInput.Close()
        [void]$child.WaitForExit(20000)
        $trace = if ($errors.IsCompletedSuccessfully) { $errors.Result } else { 'PowerShell did not close its output pipe' }
        throw "Workspace shell test timed out. $trace"
    }
    $outcome = $output.GetAwaiter().GetResult()
    if ($child.ExitCode -ne 0 -or $outcome -notmatch 'WORKSPACE TEST PASSED') {
        throw "Windows workspace isolation test failed with exit $($child.ExitCode). $outcome $($errors.GetAwaiter().GetResult())"
    }
    if ([IO.File]::ReadAllText((Join-Path $work 'output.txt')) -ne 'inside' -or
        [IO.File]::ReadAllText((Join-Path $allowed 'written.txt')) -ne 'granted' -or
        [IO.File]::ReadAllText($outside) -ne 'outside' -or
        [IO.File]::ReadAllText((Join-Path $private 'data.txt')) -ne 'private') {
        throw 'Workspace writes did not respect their filesystem grants'
    }
    if ((Get-WorkspaceAclState $work) -ne $originalPermissions) {
        throw "Project ACL changed after the command. Original: $originalPermissions. Current: $(Get-WorkspaceAclState $work)"
    }
    if ((Get-WorkspaceAclState $private) -ne $originalReservedPermissions) {
        throw "Private folder ACL changed after the command. Original: $originalReservedPermissions. Current: $(Get-WorkspaceAclState $private)"
    }
    if ((Get-WorkspaceAclState (Join-Path $work 'output.txt')) -match 'S-1-15-2-(?:\d+-){6,}\d+') {
        throw 'A generated file retained an AppContainer package permission'
    }
    $child.Dispose()

    $child = Start-WorkspaceShell "Write-Output 'RUNNING'; Start-Sleep -Seconds 30; [IO.File]::WriteAllText('unexpected.txt','not cancelled')"
    $ready = $child.StandardOutput.ReadLineAsync()
    if (!$ready.Wait(60000) -or $ready.Result -ne 'RUNNING') { $child.StandardInput.Close(); throw 'Workspace cancellation probe did not start' }
    $child.StandardInput.Close()
    if (!$child.WaitForExit(12000) -or $child.ExitCode -ne 125) { throw 'Workspace process did not stop on cancellation' }
    if ((Test-Path -LiteralPath (Join-Path $work 'unexpected.txt')) -or
        (Get-WorkspaceAclState $work) -ne $originalPermissions -or
        (Get-WorkspaceAclState $private) -ne $originalReservedPermissions) {
        throw 'Cancellation left workspace output or permissions'
    }
    $child.Dispose()
    New-Item -ItemType HardLink -Path (Join-Path $work 'unsafe-alias.txt') -Target $outside | Out-Null
    $child = Start-WorkspaceShell "Write-Output 'SHOULD NOT RUN'"
    $denial = $child.StandardError.ReadToEndAsync()
    if (!$child.WaitForExit(12000) -or $child.ExitCode -ne 125 -or $denial.GetAwaiter().GetResult() -notmatch 'hard-linked files') {
        throw 'Workspace shell did not reject a hard-linked fixture before launch'
    }
    $child.Dispose()
    Write-Host 'Native Windows PowerShell, directory authorization and cancellation verified.'
}
finally {
    if ((Test-Path -LiteralPath $fixture) -and (Split-Path -Parent $fixture) -eq $scratch.TrimEnd('\')) {
        Remove-Item -LiteralPath $fixture -Recurse -Force
    }
}
