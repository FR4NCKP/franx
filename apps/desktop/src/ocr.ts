import { execFile } from 'node:child_process';
import { join } from 'node:path';

// Lector de texto que trae Windows (Windows.Media.Ocr): gratis, sin internet y sin instalar nada.
// Va como argumento, no como archivo, para no depender de la política de scripts de cada equipo.
// Las letras de una captura son pequeñas: ampliarla al doble mejora mucho la lectura.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Select-Object -First 1 | ForEach-Object { [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($_) } }
if (-not $engine) { exit 0 }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:FRANX_IMG)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$side = [Math]::Max($decoder.PixelWidth, $decoder.PixelHeight)
$scale = [Math]::Min(2, [Math]::Min(6000, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension) / $side)
$tr = New-Object Windows.Graphics.Imaging.BitmapTransform
$tr.ScaledWidth = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelWidth * $scale))
$tr.ScaledHeight = [uint32][Math]::Max(1, [Math]::Floor($decoder.PixelHeight * $scale))
$tr.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
$bitmap = Await ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $tr, [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::Out.Write((($result.Lines | ForEach-Object { $_.Text }) -join [char]10))
`;
const POWERSHELL = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');

/** Texto de una imagen. Vacío si no hay texto, o si este Windows no tiene el lector. */
export function ocr(path: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
      env: { ...process.env, FRANX_IMG: path }, encoding: 'utf8', windowsHide: true, timeout: 60_000, maxBuffer: 5e6, signal,
    }, (error, stdout, stderr) => {
      if (error && !signal?.aborted) console.error('OCR falló', stderr.slice(0, 200).replace(/[A-Z]:\\\S+/gi, '…'));
      resolve(error ? '' : tidy(stdout));
    });
  });
}

/** Quita los iconos sueltos que lee como una letra y corrige "EI" (con i mayúscula), su error más común en español. */
function tidy(text: string): string {
  return text.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter((l) => l.length > 1 || /\d/.test(l)).join('\n').replace(/\bEI\b/g, 'El');
}
