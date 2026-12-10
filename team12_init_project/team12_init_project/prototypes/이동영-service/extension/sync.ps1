# 이동영-service 의 운영자 화면 파일을 익스텐션 폴더(extension/app/)로 복사한다.
# 원본(admin.html, css/, js/, vendor/)을 고친 뒤 이 스크립트를 실행하고, 크롬 확장 프로그램 화면에서 "새로고침"을 누른다.
# app/ 안의 파일은 직접 고치지 않는다 (다음 복사 때 덮어써진다).
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$src  = Split-Path $here -Parent
$dst  = Join-Path $here 'app'

New-Item -ItemType Directory -Force $dst | Out-Null
Copy-Item (Join-Path $src 'admin.html') $dst -Force
foreach ($d in 'css', 'js', 'vendor') {
  $to = Join-Path $dst $d
  New-Item -ItemType Directory -Force $to | Out-Null
  Copy-Item (Join-Path $src "$d\*") $to -Recurse -Force
}
Write-Host "복사 완료: $dst"
