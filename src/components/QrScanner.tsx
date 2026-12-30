import { useEffect, useRef, useState } from "react";
import { Html5Qrcode, Html5QrcodeSupportedFormats } from "html5-qrcode";
import { Camera, SwitchCamera } from "lucide-react";
import { Button, Input, Modal, Spinner } from "./ui";

type CameraInfo = { id: string; label: string };

function cameraError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  if (!window.isSecureContext) {
    return "The browser only allows the camera on https:// or on localhost. Open the app with https (or on this computer at localhost), or type the card number below.";
  }
  if (/NotAllowed|Permission/i.test(msg)) return "Camera permission is blocked. Click the camera icon in the address bar, allow it, then try again.";
  if (/NotFound|not found|Requested device/i.test(msg)) return "No camera was found on this device. Type the card number or mobile number below.";
  if (/NotReadable|Could not start|in use/i.test(msg)) return "The camera is being used by another app (Zoom, Teams, Camera…). Close it and try again.";
  return "Couldn't start the camera. Type the card number or mobile number below.";
}

export function QrScannerModal({ open, onClose, onScan }: { open: boolean; onClose: () => void; onScan: (text: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [manual, setManual] = useState("");
  const [cameras, setCameras] = useState<CameraInfo[]>([]);
  const [cameraId, setCameraId] = useState<string | null>(() => localStorage.getItem("tth-camera"));
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const handled = useRef(false);
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!open) return;
    handled.current = false;
    setError(null);
    setManual("");
    const id = "tth-qr-reader";
    let cancelled = false;

    const start = async () => {
      await new Promise((r) => setTimeout(r, 80));
      if (cancelled || !document.getElementById(id)) return;
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setError(cameraError(null));
        return;
      }
      setStarting(true);
      const scanner = new Html5Qrcode(id, {
        verbose: false,
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true,
      });
      scannerRef.current = scanner;
      const video: MediaTrackConstraints = {
        width: { ideal: 1280 },
        height: { ideal: 720 },
        ...(cameraId ? { deviceId: { exact: cameraId } } : { facingMode: "environment" }),
      };
      const run = (constraints: MediaTrackConstraints) =>
        scanner.start(
          cameraId ? { deviceId: { exact: cameraId } } : { facingMode: "environment" },
          // No qrbox: the whole camera frame is scanned, so the card doesn't have to be centred.
          { fps: 15, videoConstraints: constraints },
          (text) => {
            if (handled.current) return;
            handled.current = true;
            navigator.vibrate?.(80);
            onScanRef.current(text);
          },
          () => {},
        );
      try {
        try {
          await run(video);
        } catch (e) {
          // A remembered camera may have been unplugged; fall back to the default one.
          if (!cameraId) throw e;
          localStorage.removeItem("tth-camera");
          await run({ width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "environment" });
        }
        if (cancelled) return;
        Html5Qrcode.getCameras()
          .then((list) => !cancelled && setCameras(list.map((c, i) => ({ id: c.id, label: c.label || `Camera ${i + 1}` }))))
          .catch(() => {});
      } catch (e) {
        if (!cancelled) setError(cameraError(e));
      } finally {
        if (!cancelled) setStarting(false);
      }
    };
    start();

    return () => {
      cancelled = true;
      const s = scannerRef.current;
      scannerRef.current = null;
      if (s) {
        Promise.resolve()
          .then(() => (s.isScanning ? s.stop() : undefined))
          .catch(() => {})
          .finally(() => {
            try {
              s.clear();
            } catch {
              /* element already removed */
            }
          });
      }
    };
  }, [open, cameraId]);

  const switchCamera = () => {
    if (cameras.length < 2) return;
    const idx = cameras.findIndex((c) => c.id === cameraId);
    const next = cameras[(idx + 1) % cameras.length];
    localStorage.setItem("tth-camera", next.id);
    setCameraId(next.id);
  };

  return (
    <Modal open={open} onClose={onClose} title="Scan customer QR" size="sm">
      <div className="relative overflow-hidden rounded-2xl bg-ink">
        <div id="tth-qr-reader" className="min-h-[240px] w-full [&_video]:block [&_video]:!h-auto [&_video]:!w-full" />
        {starting && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-stone-300">
            <Spinner className="h-7 w-7" /> Starting camera…
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-stone-400">
            <Camera className="h-10 w-10" />
          </div>
        )}
        {cameras.length > 1 && !error && (
          <button
            onClick={switchCamera}
            className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium text-white"
          >
            <SwitchCamera className="h-4 w-4" /> Switch camera
          </button>
        )}
      </div>
      {error ? (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <Camera className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      ) : (
        <p className="mt-3 text-center text-sm text-stone-500">Hold the card or phone screen 15–25 cm from the camera, flat and well lit.</p>
      )}
      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (manual.trim()) onScan(manual.trim());
        }}
      >
        <Input placeholder="Card no. (TTH-000101) or mobile" value={manual} onChange={(e) => setManual(e.target.value)} />
        <Button type="submit" variant="dark">Find</Button>
      </form>
    </Modal>
  );
}
