Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "WordFunc.nsh"
!include "x64.nsh"
!define TITLE "SoleDesk TEST ${EDITION}"
!define APP "$LOCALAPPDATA\Programs\RS Nextward\${TITLE}"
!define META "Software\RS Nextward\SoleDesk TEST\${EDITION}"
!define REMOVE "Software\Microsoft\Windows\CurrentVersion\Uninstall\${TITLE}"
Name "${TITLE}"
OutFile "SoleDeskInstaller.exe"
Icon "SoleDesk.ico"
UninstallIcon "SoleDesk.ico"
VIProductVersion "${NUMERIC}"
VIAddVersionKey "ProductName" "${TITLE}"
VIAddVersionKey "CompanyName" "RS Nextward"
VIAddVersionKey "FileDescription" "${TITLE} Setup"
VIAddVersionKey "LegalCopyright" "RS Nextward"
VIAddVersionKey "FileVersion" "${VERSION}"
!uninstfinalize 'bash sign.sh "%1"' = 0
!finalize 'bash sign.sh "%1"' = 0

!define MUI_ICON "SoleDesk.ico"
!define MUI_UNICON "SoleDesk.ico"
!define MUI_WELCOMEPAGE_TITLE "Set up ${TITLE}"
!define MUI_WELCOMEPAGE_TEXT "Footwear POS for one Windows counter.$\r$\n$\r$\nThis build uses a temporary TEST signature. Use sample data only. Microsoft Edge is required.$\r$\n$\r$\nUpdating? Close the register and verify a protected backup first. This installation keeps your existing TEST profile."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\SoleDesk.exe"
!define MUI_FINISHPAGE_TEXT "Open ${TITLE} from the Start menu using this Windows account. Keep the same shortcut for every session.$\r$\n$\r$\nFor a replacement counter choose Recover an existing shop. For an upgrade use Settings > Windows App & Backups to switch versions."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro Reject message
  MessageBox MB_OK|MB_ICONSTOP "${message}" /SD IDOK
  SetErrorLevel 2
  Abort
!macroend

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "${APP}"
  ${IfNot} ${RunningX64}
    !insertmacro Reject "SoleDesk requires 64-bit Windows."
  ${EndIf}
  ReadRegStr $0 HKCU "${META}" "Publisher"
  ReadRegStr $1 HKCU "${META}" "Version"
  ${If} $0 != ""
    ${If} $0 != "${PUBLISHER}"
      !insertmacro Reject "This installer belongs to a different license publisher. Keep the existing counter."
    ${EndIf}
    ${VersionCompare} "$1" "${NUMERIC}" $2
    ${If} $2 == 1
      !insertmacro Reject "A newer version was installed here. Use the in-app rollback option."
    ${ElseIf} $2 == 0
      ReadRegStr $3 HKCU "${META}" "Payload"
      ${If} $3 != "${PAYLOAD}"
        !insertmacro Reject "Different files have the same version. Request a newer TEST package."
      ${EndIf}
    ${EndIf}
  ${ElseIf} ${FileExists} "$INSTDIR\SoleDesk.exe"
    !insertmacro Reject "Existing installation could not be identified. Contact the publisher."
  ${ElseIf} ${FileExists} "$LOCALAPPDATA\RS Nextward\SoleDesk TEST\${EDITION}\Profile\*.*"
    !insertmacro Reject "Shop data exists without installer history. Keep the profile and contact the publisher."
  ${EndIf}
FunctionEnd

Section
  SetOutPath "$INSTDIR"
  SetOverwrite on
  ${If} ${FileExists} "$INSTDIR\SoleDesk.exe"
    ClearErrors
    FileOpen $4 "$INSTDIR\SoleDesk.exe" a
    ${If} ${Errors}
      !insertmacro Reject "Close the running counter before installing this package."
    ${EndIf}
    FileClose $4
  ${EndIf}
  ClearErrors
  File "SoleDesk.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${META}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKCU "${META}" "Version" "${NUMERIC}"
  WriteRegStr HKCU "${META}" "Payload" "${PAYLOAD}"
  WriteRegStr HKCU "${REMOVE}" "DisplayName" "${TITLE}"
  WriteRegStr HKCU "${REMOVE}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REMOVE}" "Publisher" "RS Nextward"
  WriteRegStr HKCU "${REMOVE}" "DisplayIcon" "$INSTDIR\SoleDesk.exe"
  WriteRegStr HKCU "${REMOVE}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${REMOVE}" "NoModify" 1
  WriteRegDWORD HKCU "${REMOVE}" "NoRepair" 1
  CreateShortcut "$SMPROGRAMS\${TITLE}.lnk" "$INSTDIR\SoleDesk.exe"
  CreateShortcut "$DESKTOP\${TITLE}.lnk" "$INSTDIR\SoleDesk.exe"
  IfErrors 0 +3
    SetErrorLevel 1
    Abort "Installation incomplete. Close SoleDesk and retry the same installer."
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  StrCpy $INSTDIR "${APP}"
  ClearErrors
  Delete "$INSTDIR\SoleDesk.exe"
  ${If} ${Errors}
    !insertmacro Reject "Close SoleDesk before removing the application."
  ${EndIf}
  Delete "$SMPROGRAMS\${TITLE}.lnk"
  Delete "$DESKTOP\${TITLE}.lnk"
  DeleteRegKey HKCU "${REMOVE}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  ; Preserve the profile, owner backups and publisher/version binding.
SectionEnd
