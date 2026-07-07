; Inno Setup script for the Tally Sync connector (Phase 3).
;
; Produces a friendly double-click installer. The end user only:
;   1. Runs the installer.
;   2. Pastes their pairing code on one wizard page.
;   3. Clicks through to Finish.
;
; Behind the scenes it copies the self-contained exe, pairs + configures it
; (the cloud URL is baked into the binary at build time), and registers a
; scheduled task that runs it at every boot as SYSTEM. No console, no commands.
;
; Built automatically by .github/workflows/release.yml. To build locally:
;   npm run build:exe -w apps/connector      (creates release\tally-sync-connector.exe)
;   iscc installer\tally-sync.iss            (creates release\TallySyncConnectorSetup.exe)

#define AppName "Tally Sync Connector"
; AppVersion is passed by CI via /DAppVersion=<tag>; falls back to a dev label.
#ifndef AppVersion
  #define AppVersion "0.0.0-dev"
#endif
#define AppPublisher "Tally Sync"
#define ExeName "tally-sync-connector.exe"
#define TaskName "TallySyncConnector"

[Setup]
AppId={{8E3F5B2A-9C41-4E77-B1D2-TALLYSYNC0001}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={autopf}\TallySync
DisableProgramGroupPage=yes
DisableDirPage=yes
OutputBaseFilename=TallySyncConnectorSetup
OutputDir=..\release
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
SetupIconFile=

[Files]
Source: "..\release\{#ExeName}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Reconfigure Tally Sync"; Filename: "{app}\{#ExeName}"; Parameters: "--setup"
Name: "{group}\Uninstall Tally Sync"; Filename: "{uninstallexe}"

[UninstallRun]
; Remove the scheduled task and stop any running instance.
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /TN ""{#TaskName}"" /F"; Flags: runhidden; RunOnceId: "DelTask"
Filename: "{sys}\taskkill.exe"; Parameters: "/IM ""{#ExeName}"" /F"; Flags: runhidden; RunOnceId: "KillProc"

[UninstallDelete]
; Full uninstall = clean slate: remove the saved pairing/config so a later
; fresh install asks for a pairing code again. (Updates install over the top and
; do NOT run this, so pairing is preserved across updates.)
Type: filesandordirs; Name: "{commonappdata}\TallySync"

[Code]
var
  PairingPage: TInputQueryWizardPage;
  AlreadyConfigured: Boolean;

{ Has this PC been paired before? Config persists in %ProgramData%\TallySync.
  We require an actual deviceToken in the file, not just its presence, so a
  half-written/empty config doesn't cause us to skip pairing on a fresh PC. }
function IsConfigured(): Boolean;
var
  Path: String;
  Content: AnsiString;
begin
  Result := False;
  Path := ExpandConstant('{commonappdata}\TallySync\.connector-config.json');
  if FileExists(Path) and LoadStringFromFile(Path, Content) then
    Result := Pos('"deviceToken"', Content) > 0;
end;

procedure InitializeWizard;
begin
  AlreadyConfigured := IsConfigured();
  { The pairing page is shown only on a fresh (never-paired) PC. On an update it
    is skipped entirely (see ShouldSkipPage), so we only build the first-run
    prompt here. }
  PairingPage := CreateInputQueryPage(wpWelcome,
    'Connect to your dashboard', 'Enter your pairing code',
    'In your Tally Sync dashboard, open the Connectors page, click ' +
    '"Generate pairing code", and paste the code below. It links this ' +
    'computer to your organization.');
  PairingPage.Add('Pairing code (e.g. TALLY-XXXX-XXX):', False);
end;

{ Skip the pairing page on an already-connected PC — an update should be
  frictionless. To connect this PC to a different account/company later, use
  Start Menu -> "Reconfigure Tally Sync" (it offers to re-pair). }
function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = PairingPage.ID) and AlreadyConfigured;
end;

function GetPairingCode(Param: String): String;
begin
  Result := Trim(PairingPage.Values[0]);
end;

{ On a fresh PC the pairing page is shown and a code is REQUIRED. On an update
  the page is skipped (ShouldSkipPage), so this guard only fires first-time. }
function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = PairingPage.ID) and (not AlreadyConfigured)
     and (GetPairingCode('') = '') then
  begin
    MsgBox('Please paste your pairing code to continue.', mbError, MB_OK);
    Result := False;
  end;
end;

{ Stop the running connector before files are copied, so we can overwrite the
  exe during an update (otherwise the file is locked). }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Exec(ExpandConstant('{sys}\schtasks.exe'),
    '/End /TN "' + '{#TaskName}' + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Exec(ExpandConstant('{sys}\taskkill.exe'),
    '/IM "{#ExeName}" /F', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := '';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ExePath, TaskCmd: String;
  Code: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    ExePath := ExpandConstant('{app}\{#ExeName}');

    { Pair when a code was entered (required on a fresh PC, optional re-pair on
      an already-connected one). Blank on an already-connected PC = keep it. }
    if (not AlreadyConfigured) or (GetPairingCode('') <> '') then
    begin
      if (not Exec(ExePath, '--setup --pair "' + GetPairingCode('') + '"',
          '', SW_HIDE, ewWaitUntilTerminated, Code)) or (Code <> 0) then
        MsgBox('The connector was installed, but pairing did not complete ' +
          '(the code may be wrong or expired). Open Start Menu → ' +
          '"Reconfigure Tally Sync" to try again with a fresh code.',
          mbInformation, MB_OK);
    end;

    { 2. (Re)register the auto-start task to point at the (new) exe. }
    TaskCmd := '/Create /TN "' + '{#TaskName}' + '" /TR "\"' + ExePath +
      '\"" /SC ONSTART /RU SYSTEM /RL HIGHEST /F';
    Exec(ExpandConstant('{sys}\schtasks.exe'), TaskCmd, '', SW_HIDE,
      ewWaitUntilTerminated, Code);

    { 2b. schtasks bakes in laptop-hostile defaults: it WON'T start on battery,
      stops if you unplug, and kills the process after 72h. On the many Tally
      PCs that are laptops this silently prevents the connector from ever
      running. Relax those settings via PowerShell (preserves the trigger,
      action and SYSTEM principal — only the Settings block is replaced). }
    Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -ExecutionPolicy Bypass -Command "Set-ScheduledTask -TaskName ''' +
      '{#TaskName}' + ''' -Settings (New-ScheduledTaskSettingsSet ' +
      '-AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable ' +
      '-ExecutionTimeLimit ([TimeSpan]::Zero))"',
      '', SW_HIDE, ewWaitUntilTerminated, Code);

    { 3. Start it now so the user doesn't have to reboot. }
    Exec(ExpandConstant('{sys}\schtasks.exe'),
      '/Run /TN "' + '{#TaskName}' + '"', '', SW_HIDE,
      ewWaitUntilTerminated, Code);
  end;
end;
