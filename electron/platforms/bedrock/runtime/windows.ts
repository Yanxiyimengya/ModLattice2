import { execFile } from 'node:child_process';
import { readdir, access, constants } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { checkEntry, digest, safeName } from '../../../files';
import { failure } from '../../../i18n';
import { developmentFolders, type LaunchMethod, type Target } from './types';

const families = {
  retail: 'Microsoft.MinecraftUWP_8wekyb3d8bbwe',
  preview: 'Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe',
};

interface Registration { family: string; version: string; gdk: boolean; protocol: boolean; running: boolean }
async function powershell(script: string, env: Record<string, string> = {}, signal?: AbortSignal, timeout = 15000) {
  const exe = path.join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await promisify(execFile)(exe, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new(); " + script], {
    env: { ...process.env, ...env }, signal, windowsHide: true, timeout, maxBuffer: 256 * 1024,
  });
  return stdout.trim();
}

const discover = [
  "$busy = @(Get-Process -Name 'Minecraft.Windows','Minecraft.WindowsBeta','Minecraft','GameLaunchHelper' -ErrorAction SilentlyContinue).Count -gt 0",
  "$list = @(Get-AppxPackage -Name 'Microsoft.Minecraft*' | Where-Object { $_.Status -eq 'Ok' -and $_.SignatureKind -eq 'Store' -and !$_.IsDevelopmentMode -and $_.PackageFamilyName -in @('Microsoft.MinecraftUWP_8wekyb3d8bbwe','Microsoft.MinecraftWindowsBeta_8wekyb3d8bbwe') } | ForEach-Object {",
  '$a = (Get-AppxPackageManifest -Package $_.PackageFullName).Package.Applications.Application',
  "if ($a -and $_.InstallLocation) { [pscustomobject]@{ family=$_.PackageFamilyName; version=$_.Version.ToString(); gdk=($a.EntryPoint -contains 'Windows.FullTrustApplication' -or $a.Executable -contains 'GameLaunchHelper.exe'); protocol=(@($a.Extensions.Extension.Protocol.Name) -contains 'minecraft'); running=$busy } }",
  '})',
  'ConvertTo-Json -InputObject $list -Compress',
].join('\n');

export async function targetsFrom(registrations: Registration[], roaming: string, local: string) {
  const targets: Target[] = [];
  for (const item of registrations) {
    const edition = (Object.keys(families) as (keyof typeof families)[]).find(k => families[k] === item.family);
    if (!edition || !/^\d+\.\d+\.\d+\.\d+$/.test(item.version)) continue;
    const root = item.gdk ? path.join(roaming, edition === 'retail' ? 'Minecraft Bedrock' : 'Minecraft Bedrock Preview')
      : path.join(local, 'Packages', item.family, 'LocalState');
    const users = path.join(root, 'users');
    const packs = path.join(item.gdk ? path.join(users, 'shared') : root, 'games', 'com.mojang');
    const logs = path.join(root, 'logs');
    const [major, minor] = item.version.split('.').map(Number);
    const direct = item.gdk && item.protocol && (major > 1 || (major === 1 && minor >= 26));
    // Never substitute a leftover LocalState folder when GDK is registered.
    const accounts = item.gdk ? (await readdir(users, { withFileTypes: true }).catch(() => []))
      .filter(d => d.isDirectory() && safeName(d.name) && d.name.toLowerCase() !== 'shared')
      .map(d => path.join(users, d.name, 'games', 'com.mojang')) : [packs];
    for (const account of accounts) {
      const worlds = path.join(account, 'minecraftWorlds');
      const folders = [root, packs, worlds, ...Object.values(developmentFolders).map(v => path.join(packs, v))];
      try {
        for (const folder of folders) {
          await checkEntry(folder, true);
          await access(folder, constants.R_OK | constants.W_OK);
        }
      } catch { continue; }
      const key = digest(Buffer.from([item.family, packs, worlds].join('|').toLowerCase()));
      // The URI cannot specify a signed-in account. Do not ask a different
      // account to resolve the same ID if there are multiple possible stores.
      targets.push({ key, edition, layout: item.gdk ? 'GDK' : 'UWP', family: item.family, version: item.version,
        running: item.running, direct: direct && accounts.length === 1, packs, worlds, logs });
    }
  }
  return targets;
}

export async function detectTargets(signal?: AbortSignal) {
  if (process.platform !== 'win32' || !process.env.APPDATA || !process.env.LOCALAPPDATA) return [];
  const registered: Registration[] = JSON.parse(await powershell(discover, {}, signal).catch(error => { signal?.throwIfAborted(); throw error; }));
  return targetsFrom(registered, process.env.APPDATA, process.env.LOCALAPPDATA);
}

export function worldUri(id: string, method: LaunchMethod) {
  if (!safeName(id) || (method !== 'load' && method !== 'connect')) throw failure('runtime.worldConflict');
  const url = method === 'load' ? 'minecraft://?load=' : 'minecraft://connect?localLevelId=';
  return url + encodeURIComponent(id);
}

// No default handler fallback and no user-controlled PowerShell source.
export async function activate(target: Target, id: string, method: LaunchMethod, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!target.direct || target.running || families[target.edition] !== target.family) throw failure('runtime.unavailable');
  const env = { ML2_FAMILY: target.family, ML2_URI: worldUri(id, method), ML2_DB: path.join(target.worlds, id, 'db') };
  const launch = [
    "if (Get-Process -Name 'Minecraft.Windows','Minecraft.WindowsBeta','Minecraft','GameLaunchHelper' -ErrorAction SilentlyContinue) { return 'busy' }",
    '$start = [DateTime]::UtcNow',
    'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
    '$null = [Windows.System.Launcher,Windows.System,ContentType=WindowsRuntime]',
    '$options = [Windows.System.LauncherOptions,Windows.System,ContentType=WindowsRuntime]::new()',
    '$options.TargetApplicationPackageFamilyName = $env:ML2_FAMILY',
    "$method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 } | Select-Object -First 1",
    '$op = [Windows.System.Launcher]::LaunchUriAsync([Uri]$env:ML2_URI, $options)',
    '$task = $method.MakeGenericMethod([bool]).Invoke($null, @($op))',
    "if (!$task.GetAwaiter().GetResult()) { return 'failed' }",
    'return "accepted/$($start.Ticks)"',
  ].join('\n');
  // Dispatch exactly once. A deadline kills only the helper. Windows may
  // already have launched the application, so leave the log monitor active
  // without granting process control or sending a second protocol request.
  const result = await powershell(launch, env, signal, 60000).catch((error: unknown) => {
    signal?.throwIfAborted();
    if (error && typeof error === 'object' && 'killed' in error && error.killed === true &&
        'signal' in error && error.signal === 'SIGTERM') return '';
    throw failure('runtime.activationFailed');
  });
  signal?.throwIfAborted();
  if (result === 'busy') throw failure('runtime.unowned');
  if (result === 'failed') throw failure('runtime.activationFailed');
  const accepted = /^accepted\/([1-9]\d{17})$/.exec(result);
  if (!accepted) return;

  // LaunchUriAsync has no process handle. Give the read-only probe its own
  // time budget and use the UTC instant recorded before URI dispatch.
  const identity = await powershell([
    identityScript,
    '$start = [long]$env:ML2_START',
    '$timer = [Diagnostics.Stopwatch]::StartNew()',
    'while ($timer.ElapsedMilliseconds -lt 25000) {',
    "  if (Get-Process -Name 'Minecraft.Windows' -ErrorAction SilentlyContinue) {",
    '    $process = Find-TestProcess',
    '    if ($process -and $process.StartTime.ToUniversalTime().Ticks -ge $start) {',
    '      return "$($process.Id)/$($process.StartTime.Ticks)"',
    '    }',
    '  }',
    '  Start-Sleep -Milliseconds 400',
    '}',
  ].join('\n'), { ...env, ML2_START: accepted[1] }, signal, 30000).catch(() => '');
  signal?.throwIfAborted();
  const binding = /^([1-9]\d{0,9})\/([1-9]\d{17})$/.exec(identity);
  if (!binding || Number(binding[1]) > 0x7fffffff) return;
  const [, pid, ticks] = binding;
  const session = { ...env, ML2_PID: pid, ML2_TICKS: ticks };
  const controller = new AbortController();
  // Wait on this process handle without polling or keeping the game alive.
  const exited = powershell([
    '$p = Get-Process -Id ([int]$env:ML2_PID) -ErrorAction SilentlyContinue',
    'if ($p -and $p.StartTime.Ticks.ToString() -eq $env:ML2_TICKS) { $p.WaitForExit() }',
  ].join('\n'), session, controller.signal, 0).then(() => {}, () => {
    controller.signal.throwIfAborted();
    throw failure('runtime.unowned');
  });
  return {
    exited,
    detach: () => controller.abort(),
    async exit() {
      if (controller.signal.aborted) throw failure('runtime.unowned');
      const status = await powershell(closeScript, session, undefined, 25000).catch(() => undefined);
      if (status !== 'closed') throw failure('runtime.unowned');
    },
  };
}

const identityScript = `
function Find-TestProcess {
  $pkg = @(Get-AppxPackage -Name 'Microsoft.Minecraft*' | Where-Object { $_.PackageFamilyName -eq $env:ML2_FAMILY })
  if ($pkg.Count -ne 1) { return }
  $exe = Join-Path $pkg[0].InstallLocation 'Minecraft.Windows.exe'
  $apps = @(Get-CimInstance Win32_Process -Filter "Name='Minecraft.Windows.exe'" | Where-Object {
    $_.ExecutablePath -eq $exe -and $_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId
  })
  if ($apps.Count -ne 1) { return }
  $app = $apps[0]
  $prefix = '"' + $exe + '" '
  if (!$app.CommandLine.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { return }
  $argsText = $app.CommandLine.Substring($prefix.Length).Trim().Trim('"')
  if ($argsText -cne ([Uri]$env:ML2_URI).AbsoluteUri -and $argsText -cne $env:ML2_URI) { return }
  $p = Get-Process -Id $app.ProcessId -ErrorAction SilentlyContinue
  if ($p -and $p.Path -eq $exe -and [Math]::Abs(($p.StartTime - $app.CreationDate).TotalMilliseconds) -lt 2) { return $p }
}
`;

// A singleton keeps its launch arguments after switching worlds. Require
// an active writer on this world's LevelDB manifest as well as the PID,
// start time and URI. A missing/ambiguous signal can only detach.
const closeScript = identityScript + `
$p = Find-TestProcess
if (!$p -or $p.Id.ToString() -ne $env:ML2_PID -or $p.StartTime.Ticks.ToString() -ne $env:ML2_TICKS) { return }
$current = [IO.File]::ReadAllText((Join-Path $env:ML2_DB 'CURRENT')).Trim()
if ($current -notmatch '^MANIFEST-[0-9]+$') { return }
try {
  $file = [IO.File]::Open((Join-Path $env:ML2_DB $current), 'Open', 'Read', 'Read')
  $file.Dispose()
  return
} catch [IO.IOException] {
  if (($_.Exception.HResult -band 65535) -ne 32) { return }
}
$p.Refresh()
if (!$p.HasExited -and $p.CloseMainWindow() -and $p.WaitForExit(18000)) { return 'closed' }
`;
