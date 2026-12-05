Var OldMusaHomeAutostart

!define MUSA_HOME_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\Musa Home"
!define CURRENT_USER_RUN "Software\Microsoft\Windows\CurrentVersion\Run"

!macro NSIS_HOOK_PREINSTALL
  ; The app adds folder links here on its first start. Start clean so nothing of an older version stays.
  RMDir /r "$INSTDIR\server"
  ReadRegStr $OldMusaHomeAutostart HKCU "${CURRENT_USER_RUN}" "Musa Home"
  ReadRegStr $0 HKCU "${MUSA_HOME_UNINSTALL}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $1 $0 1
    ${If} $1 == '$\"'
      StrCpy $0 $0 -1 1
    ${EndIf}
    ${If} ${FileExists} "$0\uninstall.exe"
      ClearErrors
      ExecWait '"$0\uninstall.exe" /S _?=$0' $1
      ${If} ${Errors}
      ${OrIf} $1 != 0
        MessageBox MB_OK|MB_ICONEXCLAMATION "Close Musa Home from its tray menu, then run the 3rdEye installer again." /SD IDOK
        Abort
      ${EndIf}
      Delete "$0\uninstall.exe"
      RMDir "$0"
    ${Else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "Windows could not find the Musa Home uninstaller. Remove Musa Home in Settings, then run this installer again." /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
  DeleteRegValue HKCU "${CURRENT_USER_RUN}" "Musa Home"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetShellVarContext current
  CreateShortCut "$SENDTO\3rdEye.lnk" "$INSTDIR\thirdeye.exe" "--send-to" "$INSTDIR\thirdeye.exe" 0
  WriteRegStr HKCU "Software\Classes\*\shell\SendTo3rdEye" "" "Send to 3rdEye"
  WriteRegStr HKCU "Software\Classes\*\shell\SendTo3rdEye" "Icon" "$INSTDIR\thirdeye.exe"
  WriteRegStr HKCU "Software\Classes\*\shell\SendTo3rdEye\command" "" '$\"$INSTDIR\thirdeye.exe$\" --send-to $\"%1$\"'
  ${If} $OldMusaHomeAutostart != ""
    WriteRegStr HKCU "${CURRENT_USER_RUN}" "3rdEye" '$\"$INSTDIR\thirdeye.exe$\" --hidden'
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  SetShellVarContext current
  Delete "$SENDTO\3rdEye.lnk"
  DeleteRegKey HKCU "Software\Classes\*\shell\SendTo3rdEye"
  RMDir /r "$INSTDIR\server"
  RMDir "$INSTDIR"
!macroend
