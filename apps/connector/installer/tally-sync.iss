; Inno Setup script for the Tally Sync connector (Phase 3).
;
; Builds a Windows installer that:
;   1. Installs tally-sync-connector.exe into Program Files.
;   2. Runs the interactive setup (--setup) so the user enters their pairing
;      code and picks a company.
;   3. Registers the connector as an auto-starting Windows service via sc.exe,
;      so it runs on boot in the background (no Node.js required on the machine —
;      the exe is a self-contained Node SEA binary).
;
; Build it with Inno Setup 6:  iscc installer\tally-sync.iss
; (Run `npm run build:exe` first so release\tally-sync-connector.exe exists.)

#define AppName "Tally Sync Connector"
#define AppVersion "0.1.0"
#define AppPublisher "Tally Sync"
#define ExeName "tally-sync-connector.exe"
#define ServiceName "TallySyncConnector"

[Setup]
AppId={{8E3F5B2A-9C41-4E77-B1D2-TALLYSYNC0001}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={autopf}\TallySync
DefaultGroupName=Tally Sync
DisableProgramGroupPage=yes
OutputBaseFilename=TallySyncConnectorSetup
OutputDir=..\release
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern

[Files]
; The self-contained connector binary (built by `npm run build:exe`).
Source: "..\release\{#ExeName}"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Reconfigure Tally Sync"; Filename: "{app}\{#ExeName}"; Parameters: "--setup"
Name: "{group}\Uninstall Tally Sync"; Filename: "{uninstallexe}"

[Run]
; 1. Interactive setup — pairing code + company selection (shows a console).
Filename: "{app}\{#ExeName}"; Parameters: "--setup"; \
  Description: "Configure the connector (pairing code + company)"; \
  Flags: postinstall shellexec waituntilterminated

; 2. Register + start the auto-starting service (built-in Windows sc.exe).
Filename: "{sys}\sc.exe"; Parameters: "create {#ServiceName} binPath= ""{app}\{#ExeName}"" start= auto DisplayName= ""{#AppName}"""; \
  Flags: runhidden waituntilterminated
Filename: "{sys}\sc.exe"; Parameters: "description {#ServiceName} ""Syncs TallyPrime data to the Tally Sync cloud."""; \
  Flags: runhidden waituntilterminated
Filename: "{sys}\sc.exe"; Parameters: "start {#ServiceName}"; \
  Flags: runhidden waituntilterminated

[UninstallRun]
; Stop and remove the service on uninstall.
Filename: "{sys}\sc.exe"; Parameters: "stop {#ServiceName}"; Flags: runhidden; RunOnceId: "StopSvc"
Filename: "{sys}\sc.exe"; Parameters: "delete {#ServiceName}"; Flags: runhidden; RunOnceId: "DelSvc"
