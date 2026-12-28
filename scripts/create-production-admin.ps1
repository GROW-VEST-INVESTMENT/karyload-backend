$ErrorActionPreference = "Stop"

function Read-HiddenEnvironmentValue {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Prompt
  )

  $secureValue = Read-Host -Prompt $Prompt -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureValue)
  try {
    $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    [Environment]::SetEnvironmentVariable($Name, $value, "Process")
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $value = $null
    $secureValue.Dispose()
  }
}

$environmentNames = @("NODE_ENV", "KARYLOAD_ADMIN_SETUP", "MONGODB_URI", "MONGODB_DB_NAME", "JWT_SECRET")
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
}

$backendRoot = Split-Path -Parent $PSScriptRoot
Push-Location $backendRoot
try {
  [Environment]::SetEnvironmentVariable("NODE_ENV", "production", "Process")
  [Environment]::SetEnvironmentVariable("KARYLOAD_ADMIN_SETUP", "I_CONFIRM_PRODUCTION", "Process")
  [Environment]::SetEnvironmentVariable("MONGODB_DB_NAME", "", "Process")

  Read-HiddenEnvironmentValue "MONGODB_URI" "Enter the Render MONGODB_URI"
  Read-HiddenEnvironmentValue "JWT_SECRET" "Enter the current Render JWT_SECRET"

  npm run admin:create:production
  if ($LASTEXITCODE -ne 0) {
    throw "Production admin setup failed. No password or database credentials were printed."
  }
} finally {
  Pop-Location
  foreach ($name in $environmentNames) {
    [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], "Process")
  }
}
