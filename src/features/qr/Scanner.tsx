import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { Camera, CameraOff, Loader2 } from "lucide-react";
import { cn, vibrate } from "@/lib/utils";

type Status = "idle" | "starting" | "scanning" | "locked" | "denied" | "unsupported";

interface Detector {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}

/** Leitor de QR pela câmera traseira. Usa BarcodeDetector quando existe e jsQR como alternativa. */
export function Scanner({ onResult, paused }: { onResult: (text: string) => void; paused?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [enabled, setEnabled] = useState(true);
  const lastHit = useRef<string>("");

  useEffect(() => {
    if (!enabled) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unsupported");
      return;
    }
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    let detector: Detector | null = null;
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
    if (BD) {
      try {
        detector = new BD({ formats: ["qr_code"] });
      } catch {
        detector = null;
      }
    }
    setStatus("starting");
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false })
      .then(async (s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream = s;
        const v = video.current!;
        v.srcObject = s;
        await v.play().catch(() => undefined);
        setStatus("scanning");
        let last = 0;
        const tick = async (t: number) => {
          if (stopped) return;
          raf = requestAnimationFrame(tick);
          if (t - last < 140 || v.readyState < 2 || pausedRef.current) return;
          last = t;
          let text: string | null = null;
          try {
            if (detector) {
              const codes = await detector.detect(v);
              text = codes[0]?.rawValue ?? null;
            } else {
              const c = canvas.current!;
              const w = 480;
              const h = Math.round((v.videoHeight / v.videoWidth) * w) || 360;
              c.width = w;
              c.height = h;
              const ctx = c.getContext("2d", { willReadFrequently: true })!;
              ctx.drawImage(v, 0, 0, w, h);
              const img = ctx.getImageData(0, 0, w, h);
              text = jsQR(img.data, w, h, { inversionAttempts: "dontInvert" })?.data ?? null;
            }
          } catch {
            text = null;
          }
          if (text && text !== lastHit.current) {
            lastHit.current = text;
            vibrate([15, 30, 15]);
            setStatus("locked");
            onResultRef.current(text);
            setTimeout(() => {
              lastHit.current = "";
              if (!stopped) setStatus("scanning");
            }, 2500);
          }
        };
        raf = requestAnimationFrame(tick);
      })
      .catch((err: DOMException) => {
        setStatus(err?.name === "NotAllowedError" || err?.name === "SecurityError" ? "denied" : "unsupported");
      });
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [enabled]);

  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const blocked = status === "denied" || status === "unsupported";

  return (
    <div className="relative aspect-[4/5] w-full overflow-hidden rounded-[28px] bg-ink sm:aspect-[4/3]">
      <video ref={video} playsInline muted className={cn("absolute inset-0 h-full w-full object-cover", blocked && "hidden")} />
      <canvas ref={canvas} className="hidden" />
      {!blocked && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_36%,rgba(20,22,25,0.72)_37%)]" />
          <div
            className={cn(
              "relative size-[64%] max-w-72 transition-transform duration-300",
              status === "locked" ? "scale-90" : "scale-100",
            )}
          >
            {(["top-0 left-0 border-t-4 border-l-4 rounded-tl-3xl", "top-0 right-0 border-t-4 border-r-4 rounded-tr-3xl", "bottom-0 left-0 border-b-4 border-l-4 rounded-bl-3xl", "bottom-0 right-0 border-b-4 border-r-4 rounded-br-3xl"] as const).map((c) => (
              <span key={c} className={cn("absolute size-12 border-lime transition-colors", c, status === "locked" && "border-white")} />
            ))}
            {status === "scanning" && <span className="absolute inset-x-3 h-0.5 rounded-full bg-lime shadow-[0_0_18px_4px_rgba(198,244,50,0.6)] animate-scanline" />}
            {status === "locked" && <span className="absolute inset-0 rounded-3xl bg-lime/25 animate-pop" />}
          </div>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 p-4 text-center text-sm font-semibold text-paper">
        {status === "starting" && (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" /> Abrindo a câmera…
          </span>
        )}
        {status === "scanning" && "Aponte para o QR Code do equipamento ou do lote"}
        {status === "locked" && <span className="text-lime">Código lido!</span>}
      </div>
      {blocked && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-paper">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-ink-3 text-lime">
            <CameraOff className="size-7" />
          </span>
          <div className="font-display text-xl font-semibold">
            {status === "denied" ? "A câmera foi bloqueada" : "Câmera indisponível aqui"}
          </div>
          <p className="max-w-xs text-sm text-smoke">
            {status === "denied"
              ? "Libere o acesso à câmera nas configurações do navegador, ou busque pelo nome ou código abaixo."
              : "Use a busca abaixo pelo nome ou pelo código impresso na etiqueta. A câmera exige HTTPS no celular."}
          </p>
          {status === "denied" && (
            <button
              onClick={() => {
                setEnabled(false);
                setTimeout(() => setEnabled(true), 50);
              }}
              className="mt-1 inline-flex h-11 items-center gap-2 rounded-xl bg-lime px-4 font-semibold text-ink"
            >
              <Camera className="size-4" /> Tentar de novo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
