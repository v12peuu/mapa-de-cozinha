/** Envio de e-mails transacionais. Usa Resend quando configurado; caso contrário registra o conteúdo no log. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export const mailerConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.MAIL_FROM);

export async function sendMail(mail: Mail): Promise<boolean> {
  if (!mailerConfigured()) {
    if (process.env.NODE_ENV !== "test") {
      console.log(`\n[e-mail não enviado: configure RESEND_API_KEY]\nPara: ${mail.to}\nAssunto: ${mail.subject}\n${mail.text}\n`);
    }
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text }),
    });
    if (!res.ok) console.error("Falha ao enviar e-mail", res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error("Falha ao enviar e-mail", err);
    return false;
  }
}

export function appUrl(fallbackOrigin?: string): string {
  // No Render, RENDER_EXTERNAL_URL já traz o endereço público (https://estocai.onrender.com).
  return (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || fallbackOrigin || "http://localhost:5173").replace(/\/$/, "");
}
