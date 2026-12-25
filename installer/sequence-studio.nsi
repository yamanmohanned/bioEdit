; Sequence Studio installer (NSIS 3). Per-user install, no administrator rights, unsigned.
; Built by scripts/build-installer.mjs from the portable folder made by `pnpm package`. NOT built or run on Windows yet:
; see docs/update-2.1/release-gates.md. The icon comes from assets/branding and is not redrawn.
;
; Defines passed on the command line: /DAPP_DIR=<portable folder> /DOUT_FILE=<setup.exe> /DICON_FILE=<.ico> /DVERSION=<x.y.z>
Unicode true
!include "MUI2.nsh"
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
Name "Sequence Studio"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Sequence Studio"
InstallDirRegKey HKCU "Software\Sequence Studio" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Sequence Studio"
VIAddVersionKey "FileDescription" "Sequence Studio setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Sequence Studio"

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\SequenceStudio.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "${APP_DIR}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ; Shortcuts use the program's own icon (the exe carries it; the .ico is named explicitly so the shell never falls back).
  CreateDirectory "$SMPROGRAMS\Sequence Studio"
  CreateShortcut "$SMPROGRAMS\Sequence Studio\Sequence Studio.lnk" "$INSTDIR\SequenceStudio.exe" "" "$INSTDIR\resources\app\branding\sequence-studio-icon.ico" 0
  CreateShortcut "$DESKTOP\Sequence Studio.lnk" "$INSTDIR\SequenceStudio.exe" "" "$INSTDIR\resources\app\branding\sequence-studio-icon.ico" 0
  WriteRegStr HKCU "Software\Sequence Studio" "InstallDir" "$INSTDIR"
  ; Add/Remove Programs entry
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SequenceStudio" "DisplayName" "Sequence Studio"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SequenceStudio" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SequenceStudio" "DisplayIcon" "$INSTDIR\resources\app\branding\sequence-studio-icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SequenceStudio" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SequenceStudio" "NoModify" 1
SectionEnd

; Uninstall removes the program only. Cases, backups and settings live in %APPDATA%\Sequence Studio and are never touched.
Section "Uninstall"
  Delete "$SMPROGRAMS\Sequence Studio\Sequence Studio.lnk"
  RMDir "$SMPROGRAMS\Sequence Studio"
  Delete "$DESKTOP\Sequence Studio.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\SequenceStudio"
  DeleteRegKey HKCU "Software\Sequence Studio"
SectionEnd
