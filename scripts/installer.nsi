Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"

!define APPDIR "$LOCALAPPDATA\Programs\${PRODUCT}"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCT}"
!define MARKER "$INSTDIR\.tgu-install.ini"

Name "${PRODUCT}"
OutFile "${OUTPUT}"
InstallDir ""
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "CompanyName" "${AUTHOR}"
VIAddVersionKey "LegalCopyright" "© ${AUTHOR}"
VIAddVersionKey "FileDescription" "${PRODUCT} 安装程序"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!define MUI_WELCOMEPAGE_TITLE "安装 ${PRODUCT} v${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "应用将安装到当前用户的以下目录，并添加到开始菜单。$\r$\n$\r$\n$INSTDIR$\r$\n$\r$\n如已打开应用，请先保存课表并退出。重新安装会保留本地课表。"
!define MUI_WELCOMEPAGE_TITLE_3LINES
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PRODUCT}.exe"
!define MUI_FINISHPAGE_TITLE_3LINES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Var mode

Function .onInit
  ${Unless} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "请使用 64 位 Windows。" /SD IDOK
    Abort
  ${EndUnless}
  SetShellVarContext current
  ${GetParameters} $0
  ${GetOptions} $0 "/TESTINSTALL" $1
  ${If} ${Errors}
    StrCpy $mode "user"
    StrCpy $INSTDIR "${APPDIR}"
  ${Else}
    ; 仅限静默测试，要求显式传入隔离目录 /D=，禁止复用正式安装目录。
    ${IfNot} ${Silent}
    ${OrIf} $INSTDIR == ""
    ${OrIf} $INSTDIR == "${APPDIR}"
      Abort
    ${EndIf}
    StrCpy $mode "test"
  ${EndIf}
FunctionEnd

; 不强制终止正在运行的应用，以免丢失未保存的课表。
!macro CheckClosed
  ${If} ${FileExists} "$INSTDIR\${PRODUCT}.exe"
    retry:
    ClearErrors
    FileOpen $0 "$INSTDIR\${PRODUCT}.exe" a
    ${If} ${Errors}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "请保存课表并退出 ${PRODUCT} 后重试。" /SD IDCANCEL IDRETRY retry
      Abort
    ${EndIf}
    FileClose $0
  ${EndIf}
!macroend

Section "安装"
  ${DirState} "$INSTDIR" $0
  ${If} $0 == 1
    ReadINIStr $0 "${MARKER}" "${PRODUCT}" "Mode"
    ${If} $0 != $mode
      MessageBox MB_OK|MB_ICONSTOP "安装目录已有其他文件，无法安全覆盖。$\r$\n$INSTDIR" /SD IDOK
      Abort
    ${EndIf}
    !insertmacro CheckClosed
    ; 重装以安装器提供的程序为准。旧哈希资源和版本指针会干扰完整性检查。
    ; 不执行目标目录中的任何程序，不触及安装目录外的课表与偏好。
    ClearErrors
    RMDir /r "$INSTDIR\resources\app\out"
    RMDir /r "$INSTDIR\resources\app\versions"
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONSTOP "无法移除旧版程序文件，请退出应用后重试。" /SD IDOK
      Abort
    ${EndIf}
    ; 无签名的本地安装器不应继承旧版启动器和更新清单。
    !if ! /FileExists "${SOURCE}\resources\app\launch.mjs"
      Delete "$INSTDIR\resources\app\launch.mjs"
      Delete "$INSTDIR\resources\app\update-format.mjs"
      Delete "$INSTDIR\resources\app\update-public.pem"
      Delete "$INSTDIR\resources\app\update.json"
      Delete "$INSTDIR\resources\app\update.json.sig"
    !endif
  ${EndIf}

  SetOutPath "$INSTDIR"
  WriteINIStr "${MARKER}" "${PRODUCT}" "Mode" "$mode"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  File /r "${SOURCE}\*"
  ${If} $mode == "user"
    SetOutPath "$INSTDIR"
    CreateShortcut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\${PRODUCT}.exe"
    WriteRegStr HKCU "${REGKEY}" "DisplayName" "${PRODUCT}"
    WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${REGKEY}" "Publisher" "${AUTHOR}"
    WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\${PRODUCT}.exe,0"
    WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${REGKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
    WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadINIStr $mode "${MARKER}" "${PRODUCT}" "Mode"
  ${If} $INSTDIR == "${APPDIR}"
    StrCmp $mode "user" +2
    Abort
  ${Else}
    StrCmp $mode "test" +2
    Abort
  ${EndIf}
  !insertmacro CheckClosed
  ; versions 是组件更新器专用缓存，课表和偏好始终在用户数据目录。
  RMDir /r "$INSTDIR\resources\app\versions"
  !include "${SOURCE}\..\remove-files.nsh"
  ${If} $mode == "user"
    Delete "$SMPROGRAMS\${PRODUCT}.lnk"
    DeleteRegKey HKCU "${REGKEY}"
  ${EndIf}
  Delete "${MARKER}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
