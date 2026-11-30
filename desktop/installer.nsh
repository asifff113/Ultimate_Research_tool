; Additions to the installer that electron-builder generates.

; Always for the current user: no administrator password, and no question about it.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
