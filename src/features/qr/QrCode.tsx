import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { cn } from "@/lib/utils";

export const qrUrl = (token: string) => `${window.location.origin}/q/${token}`;

/** QR Code em SVG nítido para tela e impressão. O conteúdo é só um link com token aleatório. */
export function QrCode({ token, className, dark = "#141619", light = "#ffffff" }: { token: string; className?: string; dark?: string; light?: string }) {
  const [svg, setSvg] = useState<string>("");
  useEffect(() => {
    let alive = true;
    QRCode.toString(qrUrl(token), { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark, light } }).then((s) => {
      if (alive) setSvg(s);
    });
    return () => {
      alive = false;
    };
  }, [token, dark, light]);
  return (
    <div
      className={cn("aspect-square [&>svg]:h-full [&>svg]:w-full", className)}
      role="img"
      aria-label="QR Code"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
