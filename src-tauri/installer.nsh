; The app was called SimpleSnipMan before version 0.2.0. To Windows, Offcut is another app, so this
; takes the old one away, which would otherwise still start with Windows. Its snippets are not touched.

!define OLD_NAME "SimpleSnipMan"
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"

; An update makes no shortcuts, as they are normally there already.
!macro REPLACE_SHORTCUT folder
  ${If} ${FileExists} "${folder}\${OLD_NAME}.lnk"
    CreateShortcut "${folder}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "${folder}\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $R0 HKCU "${WINDOWSUNINSTKEY}\${OLD_NAME}" "InstallLocation"
  ; It is written with quotes around it.
  StrCpy $R0 $R0 -1 1
  ${If} $R0 != ""
  ${AndIf} ${FileExists} "$R0\uninstall.exe"
    !insertmacro REPLACE_SHORTCUT "$SMPROGRAMS"
    !insertmacro REPLACE_SHORTCUT "$DESKTOP"
    ReadRegStr $R1 HKCU "${RUN_KEY}" "${OLD_NAME}"
    ${If} $R1 != ""
      WriteRegStr HKCU "${RUN_KEY}" "${PRODUCTNAME}" '"$INSTDIR\${MAINBINARYNAME}.exe" --tray'
    ${EndIf}

    ; When silent it keeps the snippets. The last part makes it wait until it is done, but then it
    ; can't delete itself.
    ExecWait '"$R0\uninstall.exe" /S _?=$R0'
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
  ${EndIf}
!macroend
