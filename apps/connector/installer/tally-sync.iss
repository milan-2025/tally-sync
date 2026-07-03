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
#define AppVersion "0.1.0"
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

[Code]
var
  PairingPage: TInputQueryWizardPage;

procedure InitializeWizard;
begin
  PairingPage := CreateInputQueryPage(wpWelcome,
    'Connect to your dashboard',
    'Enter your pairing code',
    'In your Tally Sync dashboard, open the Connectors page, click ' +
    '"Generate pairing code", and paste the code below. It links this ' +
    'computer to your organization.');
  PairingPage.Add('Pairing code (e.g. TALLY-XXXX-XXX):', False);
end;

function GetPairingCode(Param: String): String;
begin
  Result := Trim(PairingPage.Values[0]);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID = PairingPage.ID then
  begin
    if GetPairingCode('') = '' then
    begin
      MsgBox('Please paste your pairing code to continue.', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ExePath, TaskCmd: String;
  Code: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    ExePath := ExpandConstant('{app}\{#ExeName}');

    { 1. Pair + configure silently (cloud URL is baked into the exe). }
    if (not Exec(ExePath, '--setup --pair "' + GetPairingCode('') + '"',
        '', SW_HIDE, ewWaitUntilTerminated, Code)) or (Code <> 0) then
      MsgBox('The connector was installed, but pairing did not complete ' +
        '(the code may be wrong or expired). Open Start Menu → ' +
        '"Reconfigure Tally Sync" to try again with a fresh code.',
        mbInformation, MB_OK);

    { 2. Register an auto-start task that runs it at boot as SYSTEM. }
    TaskCmd := '/Create /TN "' + '{#TaskName}' + '" /TR "\"' + ExePath +
      '\"" /SC ONSTART /RU SYSTEM /RL HIGHEST /F';
    Exec(ExpandConstant('{sys}\schtasks.exe'), TaskCmd, '', SW_HIDE,
      ewWaitUntilTerminated, Code);

    { 3. Start it now so the user doesn't have to reboot. }
    Exec(ExpandConstant('{sys}\schtasks.exe'),
      '/Run /TN "' + '{#TaskName}' + '"', '', SW_HIDE,
      ewWaitUntilTerminated, Code);
  end;
end;
